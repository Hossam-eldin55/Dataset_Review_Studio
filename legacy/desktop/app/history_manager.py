import json


def entry(db, session_id, seq):
    return db.execute("SELECT * FROM history WHERE session_id=? AND seq=?", (session_id, seq)).fetchone()


def commit(db, session_id, plan, after):
    seq = plan["seq"]
    kind = plan["kind"]
    encoded = json.dumps(after)
    if kind == "new":
        db.execute("DELETE FROM history WHERE session_id=? AND seq>=?", (session_id, seq))
        db.execute("INSERT INTO history VALUES (?, ?, ?, ?, ?)",
                   (session_id, seq, plan["image_id"], json.dumps(plan["before"]), encoded))
    else:
        column = "before_state" if kind == "undo" else "after_state"
        db.execute(f"UPDATE history SET {column}=? WHERE session_id=? AND seq=?",
                   (encoded, session_id, seq))
    db.execute("UPDATE sessions SET history_cursor=? WHERE id=?",
               (seq - 1 if kind == "undo" else seq, session_id))
