package main

import (
	"context"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
	"yoyowiki/internal/archive"
	"yoyowiki/internal/wiki"
)

var archiveLink = regexp.MustCompile(`\]\((?:https?://[^/\s]+/)?#projects/(\d+)(?:/(\d+)(?:/(\d+))?)?\)`)

func checkLibrary(out io.Writer, store *wiki.Store, projects *archive.Store) error {
	notes, err := store.Index()
	if err != nil {
		return err
	}
	incoming := map[string]int{}
	known := map[string]bool{}
	for _, n := range notes {
		known[n.Path] = true
		for _, link := range n.Links {
			if link.Path == "" {
				fmt.Fprintf(out, "断链  %s → %s\n", n.Path, link.Target)
			} else if link.Path != n.Path {
				incoming[link.Path]++
			}
		}
		doc, err := store.Read(n.Path)
		if err != nil {
			return err
		}
		for _, m := range archiveLink.FindAllStringSubmatch(doc.Content, -1) {
			id, _ := strconv.ParseInt(m[1], 10, 64)
			if !projects.HasReference(context.Background(), id, m[2], m[3]) {
				fmt.Fprintf(out, "失效档案引用  %s → %s\n", n.Path, m[0][2:len(m[0])-1])
			}
		}
	}
	for _, n := range notes {
		if strings.HasPrefix(n.Path, "wiki/") && n.Path != "wiki/index.md" && incoming[n.Path] == 0 {
			fmt.Fprintf(out, "无入链  %s\n", n.Path)
		}
	}
	rows, err := projects.DB.Query(`SELECT id,wiki_path FROM projects WHERE wiki_path!='' AND id NOT IN (SELECT former_id FROM project_merges)`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var path string
		if err = rows.Scan(&id, &path); err != nil {
			return err
		}
		if strings.HasSuffix(path, ".md") && !known[path] {
			fmt.Fprintf(out, "失效项目关联  #%d → %s\n", id, path)
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	fmt.Fprintf(out, "已检查 %d 篇笔记及项目关联。\n", len(notes))
	return nil
}
