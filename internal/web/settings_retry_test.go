package web_test

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"

	"github.com/prepaser/mytracker/internal/store"
	"github.com/prepaser/mytracker/internal/testutil"
)

func TestSettingsRetryAfterTimelineQueueFailure(t *testing.T) {
	for _, path := range []string{"/settings", "/api/settings"} {
		t.Run(path, func(t *testing.T) {
			cfg, st, _, _, server, _ := testutil.Setup(t)
			h := server.Handler()
			cookie := login(t, h)
			before, revision := server.Cfg.SnapshotWithRevision()
			form := settingsRetryForm(csrfToken(t, h, cookie), revision, before.TSAURL)
			form.Set("active_tab", "proofs")
			if _, err := st.Insert(&store.Location{User: "alice", Device: "phone", Tst: 123, Payload: []byte(`{}`), Digest: make([]byte, 32)}); err != nil {
				t.Fatal(err)
			}
			db, err := sql.Open("sqlite", cfg.DBPath())
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = db.Close() }()
			if _, err = db.Exec(`DELETE FROM timeline_rebuild_jobs;
				CREATE TRIGGER reject_rebuild BEFORE INSERT ON timeline_rebuild_jobs BEGIN SELECT RAISE(ABORT, 'queue unavailable'); END`); err != nil {
				t.Fatal(err)
			}
			save := settingsRetrySave(h, cookie, form)
			if path == "/api/settings" {
				save = func() *httptest.ResponseRecorder { return apiSettingsRequest(h, cookie, form) }
			}
			first := save()
			if first.Code != http.StatusInternalServerError || server.Cfg.Snapshot().SettingsRevision() != revision {
				t.Fatalf("status=%d or settings changed on queue failure", first.Code)
			}
			if path == "/api/settings" {
				var response settingsAPIResponse
				if err := json.Unmarshal(first.Body.Bytes(), &response); err != nil {
					t.Fatal(err)
				}
				if response.Error.Committed || response.Error.SettingsRevision != revision {
					t.Fatalf("unexpected error: %+v", response.Error)
				}
			} else if got := settingsRetryRevision(t, first.Body.String()); got != revision {
				t.Fatalf("revision=%q", got)
			}
			stored, err := st.LoadSettings()
			if err != nil {
				t.Fatal(err)
			}
			if err := before.ApplySettings(stored); err != nil || before.SettingsRevision() != revision {
				t.Fatalf("stored settings changed after rollback: %v", err)
			}
			if _, err = db.Exec("DROP TRIGGER reject_rebuild"); err != nil {
				t.Fatal(err)
			}
			second := save()
			want := http.StatusSeeOther
			if path == "/api/settings" {
				want = http.StatusOK
			}
			if second.Code != want || server.Cfg.Snapshot().StayRadiusM != 225 {
				t.Fatalf("retry status=%d", second.Code)
			}
			if n, err := st.TimelineJobCount(); err != nil || n != 1 {
				t.Fatalf("jobs=%d err=%v", n, err)
			}
		})
	}
}

func settingsRetryForm(csrf, revision, tsaURL string) url.Values {
	return url.Values{
		"csrf": {csrf}, "settings_revision": {revision}, "active_tab": {"tracking"},
		"tsa_url": {tsaURL}, "stay_radius_m": {"225"},
	}
}

func settingsRetrySave(handler http.Handler, cookie *http.Cookie, form url.Values) func() *httptest.ResponseRecorder {
	return func() *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/settings", strings.NewReader(form.Encode()))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.AddCookie(cookie)
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, req)
		return out
	}
}

func settingsRetryRevision(t *testing.T, body string) string {
	t.Helper()
	match := regexp.MustCompile(`name="settings_revision" value="([^"]+)"`).FindStringSubmatch(body)
	if len(match) != 2 {
		t.Fatal("no returned settings revision")
	}
	return match[1]
}
