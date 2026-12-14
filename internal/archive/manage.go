package archive

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strconv"
)

func (s *Store) Merge(ctx context.Context, source, target int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var canonical int64
	if err = tx.QueryRowContext(ctx, canonicalProject, source).Scan(&canonical); err != nil {
		return err
	}
	if err = tx.QueryRowContext(ctx, canonicalProject, target).Scan(&target); err != nil {
		return err
	}
	if canonical == target {
		return nil
	}
	if canonical != source {
		return conflict("来源项目已经合并，请刷新后重试")
	}
	var conflicts int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM sessions a JOIN sessions b USING(agent,session_id) WHERE a.project_id=? AND b.project_id=?`, source, target).Scan(&conflicts); err != nil {
		return err
	}
	if conflicts > 0 {
		return conflict("两个项目含同编号会话，请先核对原文")
	}
	if _, err = tx.ExecContext(ctx, `UPDATE sessions SET project_id=? WHERE project_id=?`, target, source); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE project_merges SET project_id=? WHERE project_id=?`, target, source); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO project_merges(former_id,project_id) VALUES(?,?)`, source, target); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE projects SET wiki_path=(SELECT wiki_path FROM projects WHERE id=?) WHERE id=? AND wiki_path=''`, source, target); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) Move(ctx context.Context, source, session, target int64) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = tx.QueryRowContext(ctx, canonicalProject, target).Scan(&target); err != nil {
		return err
	}
	if source == target {
		return nil
	}
	var agent string
	if err = tx.QueryRowContext(ctx, `SELECT agent FROM sessions JOIN session_info ON session_key=id WHERE id=? AND project_id=? AND kind='main'`, session, source).Scan(&agent); err != nil {
		return err
	}
	// A conversation and its descendants travel together, retaining old deep links.
	_, err = tx.ExecContext(ctx, `CREATE TEMP TABLE moving(id INTEGER PRIMARY KEY)`)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `WITH RECURSIVE family(id,session_id) AS (
 SELECT id,session_id FROM sessions WHERE id=?
 UNION SELECT s.id,s.session_id FROM sessions s JOIN session_info i ON s.id=i.session_key JOIN family f ON i.parent=f.session_id WHERE s.agent=? AND s.project_id=?)
 INSERT INTO moving SELECT id FROM family`, session, agent, source)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, "INSERT OR IGNORE INTO session_moves(session_key,project_id) SELECT id,? FROM moving", source)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE sessions SET project_id=? WHERE project_id=? AND id IN (SELECT id FROM moving)`, target, source)
	if err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, "DROP TABLE moving")
	if err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) DeleteEmpty(ctx context.Context, id int64) error {
	result, err := s.DB.ExecContext(ctx, `DELETE FROM projects WHERE id=? AND NOT EXISTS (SELECT 1 FROM sessions WHERE project_id=?) AND NOT EXISTS (SELECT 1 FROM project_merges WHERE project_id=? OR former_id=?) AND NOT EXISTS (SELECT 1 FROM session_moves WHERE project_id=?)`, id, id, id, id, id)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n == 0 {
		return conflict("只能删除没有会话、合并来源或历史链接的空项目")
	}
	return err
}

// Backup writes a consistent SQLite snapshot. Publish it only after verifying the copy.
func Backup(ctx context.Context, source, dest string) error {
	if _, err := os.Stat(source); err != nil {
		return err
	}
	if same, err := os.Stat(dest); err == nil {
		origin, err := os.Stat(source)
		if err != nil {
			return err
		}
		if os.SameFile(origin, same) {
			return errors.New("快照位置与源文件相同")
		}
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(dest), ".snapshot-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err = tmp.Close(); err != nil {
		return err
	}
	db, err := sql.Open("sqlite", sqliteURL(source)+"?mode=ro&_pragma=busy_timeout(10000)")
	if err != nil {
		return err
	}
	defer db.Close()
	if _, err = db.ExecContext(ctx, "VACUUM INTO ?", tmp.Name()); err != nil {
		return err
	}
	copyDB, err := sql.Open("sqlite", sqliteURL(tmp.Name())+"?mode=ro")
	if err != nil {
		return err
	}
	defer copyDB.Close()
	var check string
	if err = copyDB.QueryRowContext(ctx, "PRAGMA quick_check").Scan(&check); err != nil {
		return err
	}
	if check != "ok" {
		return errors.New("快照完整性检查失败")
	}
	var count int
	if err = copyDB.QueryRowContext(ctx, "SELECT count(*) FROM pragma_foreign_key_check").Scan(&count); err != nil {
		return err
	}
	if count != 0 {
		return errors.New("快照存在失效外键")
	}
	if err = copyDB.QueryRowContext(ctx, "SELECT count(*) FROM sessions").Scan(&count); err != nil {
		return err
	}
	if err = copyDB.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), dest)
}

func (s *Store) SessionProject(ctx context.Context, project, session int64) (int64, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT project_id FROM sessions WHERE id=? AND
 (project_id=? OR id IN (SELECT sm.session_key FROM session_moves sm LEFT JOIN project_merges m
 ON m.former_id=sm.project_id WHERE coalesce(m.project_id,sm.project_id)=?))`, session, project, project).Scan(&id)
	return id, err
}

func (s *Store) HasReference(ctx context.Context, project int64, session, seq string) bool {
	if err := s.DB.QueryRowContext(ctx, canonicalProject, project).Scan(&project); err != nil {
		return false
	}
	if session == "" {
		return true
	}
	sid, err := strconv.ParseInt(session, 10, 64)
	if err != nil {
		return false
	}
	if _, err = s.SessionProject(ctx, project, sid); err != nil {
		return false
	}
	if seq == "" {
		return true
	}
	var ok bool
	return s.DB.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM records WHERE session_key=? AND seq=?)`, sid, seq).Scan(&ok) == nil && ok
}
