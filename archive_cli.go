package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"yoyowiki/internal/archive"
)

func defaultArchiveDB(home string) string { return defaultDataPath(home, "projects.sqlite3") }

func importCommand(args []string, out io.Writer) error {
	flags := flag.NewFlagSet("yoyowiki archive", flag.ContinueOnError)
	folder := flags.String("project", "", "项目文件夹")
	file := flags.String("archive-db", "", "项目档案 SQLite 文件")
	flags.Usage = func() {
		fmt.Fprintln(flags.Output(), "yoyowiki archive -project 项目目录 [-archive-db 数据库] 会话.jsonl")
		flags.PrintDefaults()
	}
	if err := flags.Parse(args); err != nil {
		return err
	}
	if *folder == "" || flags.NArg() != 1 {
		return fmt.Errorf("用法：yoyowiki archive -project 项目目录 [-archive-db 数据库] 会话.jsonl")
	}
	if *file == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return err
		}
		*file = defaultArchiveDB(home)
	}
	project, err := filepath.Abs(*folder)
	if err != nil {
		return err
	}
	s, err := archive.Open(*file, "")
	if err != nil {
		return err
	}
	defer s.DB.Close()
	result, err := s.ImportFile(context.Background(), project, flags.Arg(0))
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "会话档案 #%d，本次新增 %d 条记录。\n", result.ID, result.Added)
	return nil
}

func backupCommand(args []string) error {
	flags := flag.NewFlagSet("yoyowiki backup", flag.ContinueOnError)
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	file := flags.String("archive-db", defaultArchiveDB(home), "项目档案 SQLite 文件")
	if err = flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 1 {
		return fmt.Errorf("用法：yoyowiki backup [-archive-db 数据库] 快照文件")
	}
	src, err := filepath.Abs(*file)
	if err != nil {
		return err
	}
	dest, err := filepath.Abs(flags.Arg(0))
	if err != nil {
		return err
	}
	return archive.Backup(context.Background(), src, dest)
}
