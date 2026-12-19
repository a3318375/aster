package archive

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

const codexLog = `{"type":"session_meta","timestamp":"2026-01-01T00:00:00Z","payload":{"id":"external-id","cwd":"/example"}}
{"type":"event_msg","payload":{"type":"user_message","message":"first question"}}
{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"first question"}]}}
{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"original answer"}]}}
{"type":"event_msg","payload":{"type":"agent_message","message":"original answer"}}
{"type":"event_msg","payload":{"type":"agent_message","message":"event-only answer"}}
{"type":"response_item","payload":{"type":"function_call","name":"example","arguments":"{}"}}
{"type":"future_event","extra":{"kept":true}}
`
const piLog = `{"type":"session","id":"external-id","version":3,"timestamp":"2026-01-01T00:00:00Z","cwd":"/example"}
{"type":"message","id":"one","parentId":null,"message":{"role":"user","content":"A question"}}
{"type":"message","id":"two","parentId":"one","message":{"role":"assistant","content":[{"type":"text","text":"Pi's answer"}]}}
{"type":"session_info","name":"Named session"}
`

func TestProjectArchive(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	dirs := filepath.Join(root, "folders")
	for _, n := range []string{"one", "two", ".hidden"} {
		if err := os.MkdirAll(filepath.Join(dirs, n), 0700); err != nil {
			t.Fatal(err)
		}
	}
	db := filepath.Join(root, "archive.sqlite3")
	s, err := Open(db, dirs)
	if err != nil {
		t.Fatal(err)
	}
	defer s.DB.Close()
	mux := http.NewServeMux()
	s.Register(mux)
	call := func(method, url, body string, want int) string {
		t.Helper()
		req := httptest.NewRequest(method, url, strings.NewReader(body))
		if method == "POST" && strings.HasSuffix(url, "/sessions") {
			req.Header.Set("Content-Type", "application/x-ndjson")
		} else {
			req.Header.Set("Content-Type", "application/json")
		}
		out := httptest.NewRecorder()
		mux.ServeHTTP(out, req)
		if out.Code != want {
			t.Fatalf("%s %s: %d %s", method, url, out.Code, out.Body.String())
		}
		return out.Body.String()
	}
	call("POST", "/api/projects/discover", "", 200)
	if got := call("POST", "/api/projects/discover", "", 200); !strings.Contains(got, `"added":0`) {
		t.Fatal(got)
	}
	folder := filepath.Join(dirs, "one")
	input, _ := json.Marshal(ProjectInput{Folder: folder, Name: "First project", Summary: "Project summary", WikiPath: "wiki/projects/one.md"})
	call("POST", "/api/projects", string(input), 409)
	call("PUT", "/api/projects/1", string(input), 200)
	base := "/api/projects/1/sessions"
	call("POST", base, codexLog, 200)
	if got := call("POST", base, codexLog, 200); !strings.Contains(got, `"added":0`) {
		t.Fatal(got)
	}
	call("POST", base, codexLog+"invalid\n", 400)
	call("POST", base, strings.Replace(codexLog, "original answer", "CHANGED", 1), 409)
	call("POST", base, strings.SplitN(codexLog, "\n", 2)[0], 409)
	call("POST", base, piLog, 200)
	call("POST", "/api/projects/2/sessions", piLog, 200)
	call("GET", "/api/projects/2/sessions/1", "", 404)
	call("GET", "/api/projects/999", "", 404)
	extend := codexLog + `{"type":"event_msg","payload":{"type":"agent_message","message":"additional"}}
`
	var wg sync.WaitGroup
	for range 3 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := s.ingest(ctx, 1, "", strings.NewReader(extend)); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	var summary struct{ Projects []Project }
	body := call("GET", "/api/projects", "", 200)
	if strings.Contains(body, "original answer") || strings.Contains(body, "external-id") {
		t.Fatal("overview leaked conversation data")
	}
	if err := json.Unmarshal([]byte(body), &summary); err != nil {
		t.Fatal(err)
	}
	if len(summary.Projects) != 2 {
		t.Fatal(summary)
	}
	for _, p := range summary.Projects {
		if p.ID == 1 && (p.Sessions != 2 || p.Messages != 6 || p.WikiPath != "wiki/projects/one.md") {
			t.Fatal(p)
		}
	}
	var transcript struct {
		Session  Session
		Messages []Message
		Next     int
	}
	get := func(url string) {
		t.Helper()
		if err := json.Unmarshal([]byte(call("GET", url, "", 200)), &transcript); err != nil {
			t.Fatal(err)
		}
	}
	get(base + "/1")
	if transcript.Session.Records != 9 || transcript.Session.Messages != 4 || len(transcript.Messages) != 5 || transcript.Messages[2].Text != "event-only answer" {
		t.Fatal(transcript)
	}
	get(base + "/1?all=1")
	if len(transcript.Messages) != 9 || !strings.Contains(transcript.Messages[7].Text, `"kept":true`) {
		t.Fatal(transcript)
	}
	growing := piLog
	for i := 0; i < 44; i++ {
		growing += fmt.Sprintf("{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"next %d\"}}\n", i)
	}
	call("POST", base, growing, 200)
	get(base + "/2")
	if transcript.Session.Title != "Named session" || len(transcript.Messages) != 40 || transcript.Next == 0 {
		t.Fatal(transcript)
	}
	last := transcript.Next
	get(fmt.Sprintf("%s/2?after=%d", base, last))
	if transcript.Messages[0].Seq <= last || len(transcript.Messages) != 6 || transcript.Next != 0 {
		t.Fatal(transcript)
	}
	// A failed first import must leave neither a partial session nor an empty project.
	failed := filepath.Join(root, "failed")
	if _, err := s.ingest(ctx, 0, failed, strings.NewReader(piLog+"{")); err == nil {
		t.Fatal("invalid file accepted")
	}
	var count int
	if err := s.DB.QueryRow("SELECT count(*) FROM projects WHERE folder=?", failed).Scan(&count); err != nil || count != 0 {
		t.Fatal(count, err)
	}
	reopened, err := Open(db, "")
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.DB.Close()
	if err = reopened.DB.QueryRow("SELECT count(*) FROM records WHERE session_key=1").Scan(&count); err != nil || count != 9 {
		t.Fatal(count, err)
	}
}

func TestMergedProjectArchive(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	s, err := Open(filepath.Join(dir, "archive.sqlite3"), "")
	if err != nil {
		t.Fatal(err)
	}
	defer s.DB.Close()
	oldFolder := filepath.Join(dir, "early")
	oldID, err := s.saveProject(ctx, 0, ProjectInput{Folder: oldFolder})
	if err != nil {
		t.Fatal(err)
	}
	mainID, err := s.saveProject(ctx, 0, ProjectInput{Folder: filepath.Join(dir, "current")})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.DB.Exec("INSERT INTO project_merges(former_id,project_id) VALUES(?,?)", oldID, mainID); err != nil {
		t.Fatal(err)
	}
	receipt, err := s.ingest(ctx, 0, oldFolder, strings.NewReader(piLog))
	if err != nil {
		t.Fatal(err)
	}
	retry, err := s.ingest(ctx, mainID, "", strings.NewReader(piLog))
	if err != nil || retry.ID != receipt.ID || retry.Added != 0 {
		t.Fatalf("merged import: %+v %v", retry, err)
	}

	mux := http.NewServeMux()
	s.Register(mux)
	get := func(url string, result any) {
		t.Helper()
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("GET", url, nil))
		if w.Code != 200 {
			t.Fatalf("GET %s: %d", url, w.Code)
		}
		if err := json.Unmarshal(w.Body.Bytes(), result); err != nil {
			t.Fatal(err)
		}
	}
	var overview struct{ Projects []Project }
	get("/api/projects", &overview)
	if len(overview.Projects) != 1 || overview.Projects[0].ID != mainID || overview.Projects[0].Sessions != 1 {
		t.Fatalf("overview: %+v", overview)
	}
	var detail struct {
		Project  Project
		Sessions []Session
	}
	get(fmt.Sprintf("/api/projects/%d", oldID), &detail)
	if detail.Project.ID != mainID || len(detail.Sessions) != 1 {
		t.Fatal(detail)
	}
	var transcript struct{ Session Session }
	get(fmt.Sprintf("/api/projects/%d/sessions/%d", oldID, receipt.ID), &transcript)
	if transcript.Session.ID != receipt.ID {
		t.Fatal(transcript)
	}
	// Imported Windows paths are opaque on Linux; metadata edits need only the project ID.
	if _, err = s.DB.Exec("UPDATE projects SET folder=? WHERE id=?", `D:\work\current`, mainID); err != nil {
		t.Fatal(err)
	}
	if _, err = s.saveProject(ctx, mainID, ProjectInput{Name: "renamed"}); err != nil {
		t.Fatal(err)
	}
}

func TestBackfillSearchMoveAndBackup(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	db := filepath.Join(dir, "test.sqlite3")
	s, err := Open(db, "")
	if err != nil {
		t.Fatal(err)
	}
	defer s.DB.Close()
	folder := filepath.Join(dir, "source")
	log := strings.ReplaceAll(codexLog, "first question", "网盘转存测试")
	log = strings.Replace(log, "\n", "\n"+`{"type":"response_item","payload":{"type":"message","role":"user","content":"<external_codex_apps_open_page>ignored" }}`+"\n", 1)
	child := strings.Replace(log, `"id":"external-id"`, `"id":"child","parent_thread_id":"external-id","thread_source":"guardian_review"`, 1)
	for _, data := range []string{log, child} {
		if _, err = s.ingest(ctx, 0, folder, strings.NewReader(data)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = s.DB.Exec("DELETE FROM session_info; DELETE FROM transcript_fts; UPDATE sessions SET title='<external_codex_apps_open_page>ignored'"); err != nil {
		t.Fatal(err)
	}
	if err = s.indexMissing(ctx); err != nil {
		t.Fatal(err)
	}
	for _, term := range []string{"转存", "网盘转存", "original answer"} {
		hits, err := s.Search(ctx, term)
		if err != nil {
			t.Fatal(err)
		}
		var messages int
		for _, h := range hits {
			if h.Seq > 0 {
				messages++
			}
			if h.Session != 1 || h.Title != "网盘转存测试" {
				t.Fatal(h)
			}
		}
		if messages != 1 {
			t.Fatal(term, hits)
		}
	}
	for _, folder := range []string{"second", "third", "fourth"} {
		if _, err = s.saveProject(ctx, 0, ProjectInput{Folder: filepath.Join(dir, folder)}); err != nil {
			t.Fatal(err)
		}
	}
	if err = s.Move(ctx, 1, 1, 2); err != nil {
		t.Fatal(err)
	}
	if err = s.Merge(ctx, 2, 3); err != nil {
		t.Fatal(err)
	}
	if err = s.Merge(ctx, 3, 4); err != nil {
		t.Fatal(err)
	}
	for _, p := range []int64{1, 2, 3, 4} {
		if !s.HasReference(ctx, p, "1", "4") || !s.HasReference(ctx, p, "2", "5") || s.HasReference(ctx, p, "1", "800") {
			t.Fatal(p)
		}
	}
	r, err := s.ingest(ctx, 0, folder, strings.NewReader(log))
	if err != nil || r.ID != 1 || r.Added != 0 {
		t.Fatal(r, err)
	}
	if err = s.DeleteEmpty(ctx, 4); err == nil {
		t.Fatal("deleted occupied project")
	}
	snap := filepath.Join(dir, "snapshot")
	if err = Backup(ctx, db, snap); err != nil {
		t.Fatal(err)
	}
	restored, err := Open(snap, "")
	if err != nil {
		t.Fatal(err)
	}
	defer restored.DB.Close()
	if !restored.HasReference(ctx, 1, "1", "4") {
		t.Fatal("lost historical link")
	}
}

func TestPortableSessionHeaders(t *testing.T) {
	root := t.TempDir()
	s, err := Open(filepath.Join(root, "archive.sqlite3"), "")
	if err != nil {
		t.Fatal(err)
	}
	defer s.DB.Close()
	for _, typ := range []string{"yoyowiki_session", "aster_session"} {
		header := fmt.Sprintf(`{"type":%q,"agent":"agent","id":%q}`, typ, typ) + "\n"
		body := header + `{"type":"message","role":"user","content":"hello"}` + "\n"
		for _, want := range []int{2, 0} {
			got, err := s.ingest(t.Context(), 0, root, strings.NewReader(body))
			if err != nil || got.Added != want {
				t.Fatalf("%s: %+v, %v", typ, got, err)
			}
		}
		if _, err := s.ingest(t.Context(), 0, root, strings.NewReader(body+header)); err == nil {
			t.Fatalf("accepted two %s headers", typ)
		}
	}
}
