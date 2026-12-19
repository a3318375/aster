package main

import (
	"embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"yoyowiki/internal/archive"
	"yoyowiki/internal/wiki"
)

//go:embed all:web/dist
var bundle embed.FS

func respond(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}
func fail(w http.ResponseWriter, err error) {
	status, message := 500, "知识库读写失败"
	switch {
	case errors.Is(err, fs.ErrNotExist):
		status, message = 404, "文件或目录不存在"
	case errors.Is(err, fs.ErrExist):
		status, message = 409, "同名文件或目录已存在"
	case errors.Is(err, wiki.ErrConflict), errors.Is(err, wiki.ErrEntryChanged):
		status, message = 409, err.Error()
	case errors.Is(err, wiki.ErrReadOnly), errors.Is(err, wiki.ErrProtected):
		status, message = 403, err.Error()
	case errors.Is(err, wiki.ErrPath):
		status, message = 400, err.Error()
	default:
		log.Print(err)
	}
	respond(w, status, map[string]string{"error": message})
}
func handlers(store *wiki.Store, projects *archive.Store) http.Handler {
	mux := http.NewServeMux()
	if projects != nil {
		projects.Register(mux)
		registerSearch(mux, store, projects)
	}
	mux.HandleFunc("GET /api/notes", func(w http.ResponseWriter, r *http.Request) {
		notes, err := store.Index()
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, 200, notes)
	})
	mux.HandleFunc("GET /api/tree", func(w http.ResponseWriter, r *http.Request) {
		tree, err := store.Tree()
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, 200, tree)
	})
	mux.HandleFunc("POST /api/folders", func(w http.ResponseWriter, r *http.Request) {
		if err := store.CreateFolder(r.URL.Query().Get("path")); err != nil {
			fail(w, err)
			return
		}
		respond(w, 201, true)
	})
	mux.HandleFunc("GET /api/removal", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		preview, err := store.PreviewRemoval(q.Get("path"), q.Get("kind"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, 200, preview)
	})
	mux.HandleFunc("DELETE /api/entry", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if err := store.Trash(q.Get("path"), q.Get("kind"), q.Get("version")); err != nil {
			fail(w, err)
			return
		}
		respond(w, 200, true)
	})
	mux.HandleFunc("GET /api/note", func(w http.ResponseWriter, r *http.Request) {
		doc, err := store.Read(r.URL.Query().Get("path"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, 200, doc)
	})
	write := func(w http.ResponseWriter, r *http.Request) {
		typ, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if typ != "application/json" {
			http.Error(w, "需要 JSON", 415)
			return
		}
		var input struct {
			Path    string
			Content *string
			Version string
		}
		r.Body = http.MaxBytesReader(w, r.Body, 6*wiki.MaxBytes+4096)
		if err := json.NewDecoder(r.Body).Decode(&input); err != nil || input.Content == nil {
			fail(w, wiki.ErrPath)
			return
		}
		create := r.Method == "POST"
		doc, err := store.Write(input.Path, *input.Content, input.Version, create)
		if err != nil {
			fail(w, err)
			return
		}
		status := 200
		if create {
			status = 201
		}
		respond(w, status, doc)
	}
	mux.HandleFunc("POST /api/notes", write)
	mux.HandleFunc("PUT /api/note", write)
	mux.HandleFunc("GET /api/", http.NotFound)
	files, _ := fs.Sub(bundle, "web/dist")
	mux.Handle("GET /", http.FileServerFS(files))
	return http.NewCrossOriginProtection().Handler(mux)
}

var version = "dev"

// Resolve each default independently for upgrades with a custom vault or archive.
func defaultDataPath(home, name string) string {
	current := filepath.Join(home, "YoyoWiki", name)
	if _, err := os.Lstat(current); os.IsNotExist(err) {
		legacy := filepath.Join(home, "Aster", name)
		if _, err := os.Lstat(legacy); !os.IsNotExist(err) {
			return legacy
		}
	}
	return current
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "backup" {
		if err := backupCommand(os.Args[2:]); err != nil && !errors.Is(err, flag.ErrHelp) {
			log.Fatal(err)
		}
		return
	}
	if len(os.Args) > 1 && os.Args[1] == "archive" {
		if err := importCommand(os.Args[2:], os.Stdout); err != nil && !errors.Is(err, flag.ErrHelp) {
			log.Fatal(err)
		}
		return
	}
	dir := flag.String("vault", "", "Markdown 知识库目录（默认用户主目录下的 YoyoWiki/vault）")
	archiveDB := flag.String("archive-db", "", "项目档案 SQLite 文件（默认 ~/YoyoWiki/projects.sqlite3）")
	projectsDir := flag.String("projects-dir", "", "手动登记时使用的项目父目录")
	check := flag.Bool("check", false, "检查知识库双链、孤立页面和项目引用")
	showVersion := flag.Bool("version", false, "显示版本")
	addr := flag.String("addr", "127.0.0.1:8787", "HTTP 监听地址")
	flag.Parse()
	if *showVersion {
		fmt.Println("YoyoWiki", version)
		return
	}
	if *dir == "" || *archiveDB == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			log.Fatal(err)
		}
		if *dir == "" {
			*dir = defaultDataPath(home, "vault")
		}
		if *archiveDB == "" {
			*archiveDB = defaultArchiveDB(home)
		}
	}
	absolute, err := filepath.Abs(*dir)
	if err != nil {
		log.Fatal(err)
	}
	if *check {
		if _, err = os.Stat(*archiveDB); err != nil {
			log.Fatal(err)
		}
		if _, err = os.Stat(absolute); err != nil {
			log.Fatal(err)
		}
	}
	root, err := wiki.OpenVault(absolute)
	if err != nil {
		log.Fatal(err)
	}
	defer root.Close()
	projects, err := archive.Open(*archiveDB, *projectsDir)
	if err != nil {
		log.Fatal(err)
	}
	defer projects.DB.Close()
	if *check {
		if err = checkLibrary(os.Stdout, &wiki.Store{Root: root}, projects); err != nil {
			log.Fatal(err)
		}
		return
	}
	log.Printf("YoyoWiki http://%s  vault=%s", *addr, absolute)
	server := &http.Server{Addr: *addr, Handler: handlers(&wiki.Store{Root: root}, projects), ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.ListenAndServe())
}
