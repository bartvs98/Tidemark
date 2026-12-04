// Package check runs update checks for all containers in the background, on a
// schedule and on demand, and keeps the latest result per container in memory
// backed by the store, so results survive restarts.
package check

import (
	"context"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/robfig/cron/v3"

	"github.com/bartvs98/tidemark/internal/docker"
	"github.com/bartvs98/tidemark/internal/registry"
	"github.com/bartvs98/tidemark/internal/resolve"
	"github.com/bartvs98/tidemark/internal/rules"
	"github.com/bartvs98/tidemark/internal/store"
	"github.com/bartvs98/tidemark/internal/version"
)

const (
	workers          = 6
	containerTimeout = 2 * time.Minute
	// afterCheckTimeout caps the AfterCheck hook (release-note prefetch), so a slow forge
	// can't hold a worker for the rest of the run.
	afterCheckTimeout = 3 * time.Minute
	// followUpWorkers run the follow-ups AfterCheck queues (automatic AI summaries), once
	// every image is checked.
	followUpWorkers = 2
	// errCancelled is the run error of a run cut short by shutdown.
	errCancelled = "cancelled at shutdown"
)

// staleRetryDelay is how long after the last refusal a run asks again, once every image is checked,
// for the tag lists the registry rate-limited (a variable so tests can skip the wait).
var staleRetryDelay = 30 * time.Second

// Triggers say what started a run.
const (
	TriggerStartup  = "startup"
	TriggerSchedule = "schedule"
	TriggerManual   = "manual"
)

// Entry is a container's latest result. A failed check doesn't replace a good result:
// Result and CheckedAt stay those of the last successful check, and Err and FailedAt
// say that refreshing it failed. CheckedAt is zero if no check ever succeeded.
type Entry struct {
	ImageRef  string // what was checked: a result only applies while the
	ImageID   string // container still runs this exact image
	Rules     string // with these rules (fingerprint, "" for none)
	Result    resolve.Result
	Err       string    // the last attempt failed with this, "" if it succeeded
	ErrKind   string    // registry.Kind of Err (rate-limit, timeout, …), "" if unclassified
	CheckedAt time.Time // last successful check
	FailedAt  time.Time // the failed attempt Err is from
}

// valid says whether the entry applies to a container running image ref/id with rules fp.
func (e Entry) valid(ref, id, fp string) bool {
	return e.ImageRef == ref && e.ImageID == id && e.Rules == fp
}

type Status struct {
	Running    bool
	Trigger    string
	StartedAt  *time.Time
	FinishedAt *time.Time
	Done       int // images checked so far in the current/last run
	Total      int
	// Follow-ups queued by AfterCheck (automatic AI summaries) and how many have run;
	// they run after every image is checked, while the run is still running.
	FollowUps, FollowUpsDone int
	Err                      string     // the run itself failed (e.g. Docker unreachable)
	NextRunAt                *time.Time // next scheduled run, nil without a schedule
}

// AfterCheck runs after a container's image was checked successfully (once per image
// and rules), e.g. to prefetch release notes. It runs inside the check run's worker. It
// can return a follow-up (nil for none) for slow work that shouldn't hold a worker, such
// as an AI summary: follow-ups run once every image is checked, before the run finishes
// and its AfterRun hook, so that hook sees what they did.
type AfterCheck func(ctx context.Context, c docker.Container, rs rules.Rules, r resolve.Result) (followUp func(context.Context))

// AfterRun runs once a run has finished and recorded its end, unless the run itself failed
// (Docker unreachable) or was cancelled. It runs inside the run's goroutine, so Wait also
// waits for it.
type AfterRun func(ctx context.Context, run Finished)

// Finished is the run an AfterRun hook follows. Status may already describe a newer run
// by the time the hook looks, so the hook gets its own copy.
type Finished struct {
	ID         int64 // check_runs.id; 0 when the run couldn't be recorded
	Trigger    string
	StartedAt  time.Time
	FinishedAt time.Time
	Images     int
}

type Service struct {
	source docker.Source
	reg    resolve.Registry
	store  *store.Store
	log    *slog.Logger
	after  AfterCheck
	ran    AfterRun

	rulesPath string // config file; "" means labels only

	mu       sync.RWMutex
	results  map[string]Entry              // by container name
	last     map[string]store.HistoryEntry // newest history row by container name
	status   Status
	runDone  chan struct{} // closed when the current (or last) run has fully ended, see Wait
	cron     *cron.Cron    // nil when scheduled checks are off
	cronID   cron.EntryID
	cronStop func() bool // undoes the ctx hook that stops cron
	spec     string
	rules    *rules.File // last config file that loaded; nil if none did
	rulesErr string      // why the config file last failed to load, "" if it loaded

	// Effective rules by container ID, so labels (and a tag_pattern's regexp) aren't parsed
	// again on every read. Pruned to the listed containers at the start of each run.
	memoMu sync.Mutex
	memo   map[string]memoRules
}

// memoRules is a container's rules and what they were derived from.
type memoRules struct {
	file      *rules.File
	name, ref string
	labels    map[string]string
	rules     rules.Rules
}

func New(source docker.Source, reg resolve.Registry, st *store.Store, log *slog.Logger) *Service {
	return &Service{source: source, reg: reg, store: st, log: log, results: map[string]Entry{}, last: map[string]store.HistoryEntry{},
		memo: map[string]memoRules{}}
}

// SetAfterCheck installs a hook that runs after each successfully checked image.
func (s *Service) SetAfterCheck(fn AfterCheck) { s.after = fn }

// SetAfterRun installs a hook that runs after each run that finished without a run error.
func (s *Service) SetAfterRun(fn AfterRun) { s.ran = fn }

// UseRulesFile loads per-container rules from the config file at path now, and again at
// the start of every check run, so edits apply without a restart. A file that fails to
// load is logged and reported by RulesError; the last good one stays in use.
func (s *Service) UseRulesFile(path string) {
	s.rulesPath = path
	s.reloadRules()
}

func (s *Service) reloadRules() {
	if s.rulesPath == "" {
		return
	}
	f, err := rules.Load(s.rulesPath)
	s.mu.Lock()
	defer s.mu.Unlock()
	if err != nil {
		s.rulesErr = err.Error()
		s.log.Warn("config file not loaded, keeping the previous rules", "path", s.rulesPath, "err", err)
		return
	}
	s.rules, s.rulesErr = f, ""
}

// Rules returns a container's effective rules: its labels merged with the config file.
// Callers must not modify the result's map and slice.
func (s *Service) Rules(c docker.Container) rules.Rules {
	s.mu.RLock()
	f := s.rules
	s.mu.RUnlock()
	s.memoMu.Lock()
	m, ok := s.memo[c.ID]
	s.memoMu.Unlock()
	if ok && m.file == f && m.name == c.Name && m.ref == c.ImageRef && maps.Equal(m.labels, c.Labels) {
		return m.rules
	}
	rs := f.For(c.Name, c.ImageRef, c.Labels)
	rs.Problems = slices.Clip(rs.Problems)
	s.memoMu.Lock()
	s.memo[c.ID] = memoRules{file: f, name: c.Name, ref: c.ImageRef, labels: c.Labels, rules: rs}
	s.memoMu.Unlock()
	return rs
}

// pruneRules drops the memoised rules of containers that aren't in list.
func (s *Service) pruneRules(list []docker.Container) {
	ids := make(map[string]bool, len(list))
	for _, c := range list {
		ids[c.ID] = true
	}
	s.memoMu.Lock()
	maps.DeleteFunc(s.memo, func(id string, _ memoRules) bool { return !ids[id] })
	s.memoMu.Unlock()
}

// RulesError says why the config file couldn't be loaded, "" if it could (or there is none).
func (s *Service) RulesError() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.rulesErr
}

// Load restores results, the last run's status and each container's newest history
// row from the store.
func (s *Service) Load(ctx context.Context) error {
	rows, err := s.store.Results(ctx)
	if err != nil {
		return fmt.Errorf("load results: %w", err)
	}
	last, err := s.store.LastHistory(ctx)
	if err != nil {
		return fmt.Errorf("load history: %w", err)
	}
	run, ok, err := s.store.LastFinishedRun(ctx)
	if err != nil {
		return fmt.Errorf("load last run: %w", err)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	for _, r := range rows {
		s.results[r.ContainerName] = fromRow(r)
	}
	for name, h := range last {
		s.last[name] = h
	}
	if ok {
		started := run.StartedAt
		s.status = Status{Trigger: run.Trigger, StartedAt: &started, FinishedAt: run.FinishedAt, Done: run.Images, Total: run.Images, Err: run.Error}
	}
	return nil
}

// LastFinished is when the last run completed, zero if never.
func (s *Service) LastFinished() time.Time {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.status.FinishedAt == nil {
		return time.Time{}
	}
	return *s.status.FinishedAt
}

// SetSchedule replaces the check schedule; "" turns scheduled checks off. Specs use the
// standard cron syntax ("0 */6 * * *", "@daily", "@every 3h"), in the server's time zone
// unless prefixed with "CRON_TZ=Europe/Amsterdam". The cron stops when ctx ends; runs it
// starts use ctx too, so replacing the schedule never cancels a running check.
func (s *Service) SetSchedule(ctx context.Context, spec string) error {
	var c *cron.Cron
	var id cron.EntryID
	if spec != "" {
		c = cron.New()
		var err error
		if id, err = c.AddFunc(spec, func() { s.Start(ctx, TriggerSchedule) }); err != nil {
			return fmt.Errorf("schedule %q: %w", spec, err)
		}
		c.Start()
	}
	s.mu.Lock()
	old, oldStop := s.cron, s.cronStop
	s.cron, s.cronID, s.spec, s.cronStop = c, id, spec, nil
	if c != nil {
		s.cronStop = context.AfterFunc(ctx, func() { c.Stop() })
	}
	s.mu.Unlock()
	if old != nil {
		oldStop()
		old.Stop() // only stops the timer; a run it started keeps going
	}
	return nil
}

// Schedule returns the current spec ("" = off).
func (s *Service) Schedule() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.spec
}

// Start begins a check run in the background. It returns false if one is already running.
func (s *Service) Start(ctx context.Context, trigger string) bool {
	s.mu.Lock()
	if s.status.Running {
		s.mu.Unlock()
		return false
	}
	now := time.Now()
	s.status = Status{Running: true, Trigger: trigger, StartedAt: &now}
	done := make(chan struct{})
	s.runDone = done
	s.mu.Unlock()

	go func() {
		defer close(done)
		s.run(ctx, trigger, now)
	}()
	return true
}

// Wait blocks until the running check run, if any, has ended (including writing its finish
// time), or until ctx ends, in which case it returns ctx.Err(). Used at shutdown before the
// database closes.
func (s *Service) Wait(ctx context.Context) error {
	s.mu.RLock()
	done := s.runDone
	s.mu.RUnlock()
	if done == nil {
		return nil
	}
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (s *Service) Status() Status {
	s.mu.RLock()
	defer s.mu.RUnlock()
	st := s.status
	if s.cron != nil {
		if next := s.cron.Entry(s.cronID).Next; !next.IsZero() {
			st.NextRunAt = &next
		}
	}
	return st
}

// Result returns the latest result for a container, if it was checked against the
// image the container runs now and with its current rules. After a pull and recreate,
// or a label change (which recreates the container, often with the same image), the
// old result is stale. Ignored containers have none.
func (s *Service) Result(c docker.Container) (Entry, bool) {
	rs := s.Rules(c)
	s.mu.RLock()
	defer s.mu.RUnlock()
	e, ok := s.results[c.Name]
	if !ok || rs.Ignore || !e.valid(c.ImageRef, c.Image.ID, rs.Fingerprint()) {
		return Entry{}, false
	}
	return e, true
}

// Unchecked counts the containers that should have a result but have no valid one:
// never checked, or checked against another image or other rules. Ignored ones don't count.
// A failed check counts as checked, whether or not it kept an earlier result, so a
// failing refresh doesn't force a check at every startup.
func (s *Service) Unchecked(ctx context.Context) (int, error) {
	list, err := s.source.Containers(ctx)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, c := range list {
		if _, ok := s.Result(c); !ok && !s.Rules(c).Ignore {
			n++
		}
	}
	return n, nil
}

// group is a set of containers that share one check: same image, same rules.
type group struct {
	containers []docker.Container
	rules      rules.Rules
}

func (s *Service) run(ctx context.Context, trigger string, started time.Time) {
	runID, err := s.store.StartRun(ctx, trigger, started)
	if err != nil {
		s.log.Warn("check: can't record run", "err", err)
	}

	// Check now looks again: caches from before the run don't count, but the groups
	// within it still share what it fetched.
	if trigger == TriggerManual {
		ctx = registry.FreshSince(ctx, started)
	}
	s.reloadRules()
	list, err := s.source.Containers(ctx)
	if err != nil {
		s.finish(ctx, runID, 0, err.Error())
		s.log.Warn("check failed", "trigger", trigger, "err", err)
		return
	}
	s.pruneRules(list)

	// Containers running the same image with the same rules share one check.
	// Ignored containers aren't checked and lose any result they had.
	groups := map[string]*group{}
	var order []string
	keep := make([]string, 0, len(list))
	for _, c := range list {
		rs := s.Rules(c)
		if rs.Ignore {
			continue
		}
		keep = append(keep, c.Name)
		key := c.ImageRef + "@" + c.Image.ID + "#" + rs.Fingerprint()
		g, seen := groups[key]
		if !seen {
			g = &group{rules: rs}
			groups[key] = g
			order = append(order, key)
		}
		g.containers = append(g.containers, c)
	}
	s.mu.Lock()
	s.status.Total = len(order)
	s.mu.Unlock()

	jobs := make(chan *group)
	var followUps []func(context.Context) // guarded by s.mu
	var stale []staleCheck                // checked from an older tag list; guarded by s.mu
	// after runs the after-check hook for a group's successful result.
	after := func(g *group, entry Entry) {
		if entry.Err == "" && s.after != nil {
			actx, cancel := context.WithTimeout(ctx, afterCheckTimeout)
			if f := s.after(actx, g.containers[0], g.rules, entry.Result); f != nil {
				s.mu.Lock()
				followUps = append(followUps, f)
				s.status.FollowUps = len(followUps)
				s.mu.Unlock()
			}
			cancel()
		}
	}
	save := func(g *group, entry Entry) {
		for _, c := range g.containers {
			s.save(ctx, c.Name, entry, runID)
		}
	}
	var wg sync.WaitGroup
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for g := range jobs {
				entry := s.checkOne(ctx, g.containers[0], g.rules)
				if ctx.Err() != nil {
					continue // cut short at shutdown: not a failure of this image
				}
				// The hook waits for the retry of a stale result, so it runs once, on the result kept.
				isStale := entry.Err == "" && !entry.Result.TagsFrom.IsZero()
				if !isStale {
					after(g, entry)
				}
				save(g, entry)
				s.mu.Lock()
				if isStale {
					stale = append(stale, staleCheck{g, entry, time.Now()})
				}
				s.status.Done++
				s.mu.Unlock()
			}
		}()
	}
dispatch:
	for _, key := range order {
		select {
		case jobs <- groups[key]:
		case <-ctx.Done():
			break dispatch
		}
	}
	close(jobs)
	wg.Wait()
	if retry := s.retryStale(ctx, stale, save, after); retry != (store.RunRetry{}) && runID != 0 {
		if err := s.store.RecordRetry(context.WithoutCancel(ctx), runID, retry); err != nil {
			s.log.Warn("check: can't record the retry", "err", err)
		}
	}
	s.runFollowUps(ctx, followUps)

	// Recorded as failed, so the next start checks again and stats don't count it as a
	// short, successful run. Results are kept as they are.
	if ctx.Err() != nil {
		s.mu.RLock()
		done := s.status.Done
		s.mu.RUnlock()
		s.finish(ctx, runID, done, errCancelled)
		s.log.Info("check cancelled", "trigger", trigger, "took", time.Since(started).Round(time.Millisecond))
		return
	}

	// Forget containers that no longer exist or are ignored now.
	current := make(map[string]bool, len(keep))
	for _, name := range keep {
		current[name] = true
	}
	if err := s.store.KeepResults(ctx, keep); err != nil {
		s.log.Warn("check: can't prune results", "err", err)
	}
	s.mu.Lock()
	for name := range s.results {
		if !current[name] {
			delete(s.results, name)
		}
	}
	s.mu.Unlock()

	finished := s.finish(ctx, runID, len(order), "")
	s.log.Info("check finished", "trigger", trigger, "images", len(order), "containers", len(list),
		"ignored", len(list)-len(keep), "took", time.Since(started).Round(time.Millisecond))
	if s.ran != nil {
		s.ran(ctx, Finished{ID: runID, Trigger: trigger, StartedAt: started, FinishedAt: finished, Images: len(order)})
	}
}

// staleCheck is a group checked from an older tag list, with that result and when it came.
type staleCheck struct {
	g     *group
	entry Entry
	at    time.Time
}

// retryAt is when the stale checks may ask again: staleRetryDelay after the last refusal,
// so a refusal early in a long run needs little or no wait at the end.
func retryAt(checks []staleCheck) time.Time {
	var last time.Time
	for _, sc := range checks {
		if sc.at.After(last) {
			last = sc.at
		}
	}
	return last.Add(staleRetryDelay)
}

// retryStale checks the groups whose tag list the registry rate-limited once more, at
// retryAt, asking the registry again rather than reusing the refusal. The retries share one
// FreshSince, so groups on the same repo share one request (or refusal), and run workers at
// a time. Only a result from a fresh list replaces the one already saved; another refusal
// keeps it. Either way the after-check hook then runs on the result kept. It returns how
// long it waited and how many groups it retried (none when cut short while waiting).
func (s *Service) retryStale(ctx context.Context, checks []staleCheck, save, after func(*group, Entry)) store.RunRetry {
	if len(checks) == 0 {
		return store.RunRetry{}
	}
	var out store.RunRetry
	if wait := time.Until(retryAt(checks)); wait > 0 {
		start := time.Now()
		select {
		case <-time.After(wait):
		case <-ctx.Done():
			return store.RunRetry{Wait: time.Since(start)}
		}
		out.Wait = time.Since(start)
	}
	freshCtx := registry.FreshSince(ctx, time.Now())
	var fresh atomic.Int32
	var wg sync.WaitGroup
	sem := make(chan struct{}, workers)
	for _, sc := range checks {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer func() { <-sem; wg.Done() }()
			entry := s.checkOne(freshCtx, sc.g.containers[0], sc.g.rules)
			if ctx.Err() != nil {
				return
			}
			if entry.Err == "" && entry.Result.TagsFrom.IsZero() {
				save(sc.g, entry)
				fresh.Add(1)
			} else {
				entry = sc.entry
			}
			after(sc.g, entry)
		}()
	}
	wg.Wait()
	out.Count, out.Fresh = len(checks), int(fresh.Load())
	s.log.Info("check: retried rate-limited tag lists", "images", out.Count, "fresh", out.Fresh, "waited", out.Wait.Round(time.Millisecond))
	return out
}

// runFollowUps runs the follow-ups AfterCheck queued, followUpWorkers at a time, until
// they're done or ctx ends.
func (s *Service) runFollowUps(ctx context.Context, fs []func(context.Context)) {
	work := make(chan func(context.Context))
	var wg sync.WaitGroup
	for range min(followUpWorkers, len(fs)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for f := range work {
				f(ctx)
				s.mu.Lock()
				s.status.FollowUpsDone++
				s.mu.Unlock()
			}
		}()
	}
queue:
	for _, f := range fs {
		select {
		case work <- f:
		case <-ctx.Done():
			break queue
		}
	}
	close(work)
	wg.Wait()
}

func (s *Service) checkOne(ctx context.Context, c docker.Container, rs rules.Rules) Entry {
	entry := Entry{ImageRef: c.ImageRef, ImageID: c.Image.ID, Rules: rs.Fingerprint()}
	if c.Image.Missing {
		entry.Err, entry.FailedAt = "the container's image is no longer on this host", time.Now()
		if c.Image.InspectError != "" {
			entry.Err = "inspecting the image failed: " + c.Image.InspectError
		}
		return entry
	}
	ctx, cancel := context.WithTimeout(ctx, containerTimeout)
	defer cancel()
	r, err := resolve.Resolve(ctx, s.reg, c, resolveOptions(rs))
	if err != nil {
		entry.Err, entry.ErrKind, entry.FailedAt = err.Error(), string(registry.KindOf(err)), time.Now()
		s.log.Debug("check: container failed", "container", c.Name, "err", err)
		return entry
	}
	entry.Result, entry.CheckedAt = r, time.Now()
	return entry
}

func resolveOptions(rs rules.Rules) resolve.Options {
	return resolve.Options{Prerelease: rs.Prerelease, TagPattern: rs.TagPattern, Pin: rs.Pin, HoldMajor: !rs.AllowMajor}
}

func (s *Service) save(ctx context.Context, name string, e Entry, runID int64) {
	s.mu.Lock()
	// A failure (e.g. no network yet after waking from sleep) keeps the last good result
	// for this image and rules, and only records that refreshing it failed.
	if prev, ok := s.results[name]; ok && e.Err != "" && !prev.CheckedAt.IsZero() && prev.valid(e.ImageRef, e.ImageID, e.Rules) {
		prev.Err, prev.ErrKind, prev.FailedAt = e.Err, e.ErrKind, e.FailedAt
		e = prev
	}
	s.results[name] = e
	h, changed := s.historyFor(name, e)
	s.mu.Unlock()
	if err := s.store.SaveResult(ctx, toRow(name, e, runID)); err != nil {
		s.log.Warn("check: can't save result", "container", name, "err", err)
	}
	if changed {
		if err := s.store.AddHistory(ctx, h); err != nil {
			s.log.Warn("check: can't record history", "container", name, "err", err)
		}
	}
}

// historyFor returns the history row a successful check of a container adds, if any: a
// first row when there's none yet, a change row when the image differs from the newest
// row's. Comparing with the last history row, not the last result, means a failed check
// in between doesn't lose the from-version. Call with s.mu held; it updates s.last.
func (s *Service) historyFor(name string, e Entry) (store.HistoryEntry, bool) {
	if e.Err != "" {
		return store.HistoryEntry{}, false
	}
	prev, seen := s.last[name]
	if seen && prev.ImageID == e.ImageID {
		return store.HistoryEntry{}, false
	}
	h := store.HistoryEntry{ContainerName: name, ImageID: e.ImageID, Running: e.Result.Running, DetectedAt: e.CheckedAt, Via: "check"}
	if seen {
		h.PrevImageID, h.PrevRunning = prev.ImageID, prev.Running
	}
	s.last[name] = h
	return h, true
}

// finish records the run's end and returns when that was.
func (s *Service) finish(ctx context.Context, runID int64, images int, errMsg string) time.Time {
	now := time.Now()
	s.mu.Lock()
	s.status.Running = false
	s.status.FinishedAt = &now
	s.status.Err = errMsg
	s.mu.Unlock()
	if runID != 0 {
		// The run's own context may be cancelled at shutdown; still record how it ended.
		if err := s.store.FinishRun(context.WithoutCancel(ctx), runID, now, images, errMsg); err != nil {
			s.log.Warn("check: can't record run end", "err", err)
		}
	}
	return now
}

func toRow(name string, e Entry, runID int64) store.Result {
	r := e.Result
	return store.Result{
		ContainerName: name, ImageRef: e.ImageRef, ImageID: e.ImageID,
		Running: r.Running, Source: string(r.Source), Latest: r.Latest, LatestInMajor: r.LatestInMajor,
		Class: string(r.Class), Floating: r.Floating, NewImage: r.NewImage,
		Held: r.Held, HeldBy: r.HeldBy, TagDigest: r.TagDigest, Rules: e.Rules,
		Error: e.Err, ErrorKind: e.ErrKind, CheckedAt: e.CheckedAt, FailedAt: e.FailedAt, TagsFrom: r.TagsFrom, RunID: runID,
	}
}

func fromRow(r store.Result) Entry {
	return Entry{
		ImageRef: r.ImageRef, ImageID: r.ImageID, Rules: r.Rules,
		Err: r.Error, ErrKind: r.ErrorKind, CheckedAt: r.CheckedAt, FailedAt: r.FailedAt,
		Result: resolve.Result{
			Running: r.Running, Source: resolve.Source(r.Source), Latest: r.Latest, LatestInMajor: r.LatestInMajor,
			Class: version.Class(r.Class), Floating: r.Floating, NewImage: r.NewImage, Held: r.Held, HeldBy: r.HeldBy, TagDigest: r.TagDigest,
			TagsFrom: r.TagsFrom,
		},
	}
}
