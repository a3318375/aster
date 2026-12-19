package main

import (
	"net/http"
	"strings"
	"unicode/utf8"
	"yoyowiki/internal/archive"
	"yoyowiki/internal/wiki"
)

type noteHit struct {
	Path    string `json:"path"`
	Title   string `json:"title"`
	Excerpt string `json:"excerpt"`
}

func registerSearch(mux *http.ServeMux, store *wiki.Store, projects *archive.Store) {
	mux.HandleFunc("GET /api/search", func(w http.ResponseWriter, r *http.Request) {
		q := strings.TrimSpace(r.URL.Query().Get("q"))
		if q == "" || utf8.RuneCountInString(q) > 200 || strings.ContainsRune(q, 0) {
			respond(w, 400, map[string]string{"error": "请输入 1 到 200 个字符"})
			return
		}
		hits, err := projects.Search(r.Context(), q)
		if err != nil {
			fail(w, err)
			return
		}
		notes, err := store.Index()
		if err != nil {
			fail(w, err)
			return
		}
		titles, body := []noteHit{}, []noteHit{}
		needle := strings.ToLower(q)
		for _, n := range notes {
			if r.Context().Err() != nil {
				return
			}
			if strings.Contains(strings.ToLower(n.Title+" "+n.Path), needle) {
				titles = append(titles, noteHit{n.Path, n.Title, n.Path})
				continue
			}
			doc, err := store.Read(n.Path)
			if err != nil {
				continue
			}
			lower := strings.ToLower(doc.Content)
			if at := strings.Index(lower, needle); at >= 0 {
				pos := utf8.RuneCountInString(lower[:at])
				runes := []rune(doc.Content)
				body = append(body, noteHit{n.Path, n.Title, string(runes[max(0, pos-30):min(len(runes), pos+80)])})
			}
		}
		respond(w, 200, map[string]any{"notes": append(titles, body...), "archive": hits})
	})
}
