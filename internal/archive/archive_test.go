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
