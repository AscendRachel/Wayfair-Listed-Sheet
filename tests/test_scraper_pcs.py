import json
import sys
import time

from app import db
from tests.test_recheck import ROOT


def _hb(c, agent_id, name, host=None):
    key = c.get("/api/scraper/key").json()["key"]
    body = {"agent_id": agent_id, "name": name, "state": "running", "workers": 2}
    if host:
        body["host"] = host
    r = c.post("/api/agent/heartbeat", json=body, headers={"X-Agent-Key": key})
    assert r.status_code == 200, r.text


def test_the_scraper_page_lists_every_running_pc(loaded):
    _hb(loaded, "pc-a", "Ace", host="DESKTOP-ACE")
    _hb(loaded, "pc-b", "Bea", host="DESKTOP-BEA")
    db.conn().execute("INSERT INTO agents(id, name, state, last_seen) VALUES('pc-old', 'Old PC', 'stopped', ?)", (time.time() - 3 * 86400,))
    d = loaded.get("/api/scraper").json()
    rows = {a["name"]: a for a in d["agents"]}
    assert set(rows) == {"Ace", "Bea"} and d["hidden_agents"] == 1          # a PC gone for days is hidden, not listed
    assert rows["Ace"]["host"] == "DESKTOP-ACE" and rows["Ace"]["online"] and not rows["Ace"]["shared_by"]


def test_two_pcs_sharing_one_scraper_id_are_pointed_out(loaded):
    _hb(loaded, "pc-copied", "Ace")                 # older scrapers: one settings file copied to two PCs
    _hb(loaded, "pc-copied", "Michael")
    row = next(a for a in loaded.get("/api/scraper").json()["agents"] if a["id"] == "pc-copied")
    assert row["shared_by"] == ["Ace", "Michael"]


def test_a_settings_file_copied_from_another_pc_gets_a_new_scraper_id(tmp_path, monkeypatch):
    sys.path.insert(0, str(ROOT / "scraper"))
    import scraper_app as sa
    f = tmp_path / "scraper_settings.json"
    monkeypatch.setattr(sa, "SETTINGS_FILE", f)
    monkeypatch.setattr(sa.socket, "gethostname", lambda: "DESKTOP-NEW")
    monkeypatch.setattr(sa, "machine_id", lambda: "DESKTOP-NEW|guid-new")
    f.write_text(json.dumps({"agent_id": "pc-111", "machine": "DESKTOP-OLD|guid-old", "pc_name": "Ace"}), encoding="utf-8")
    s = sa.load_settings()
    assert s["agent_id"] != "pc-111" and s["pc_name"] == "DESKTOP-NEW" and s["machine"] == "DESKTOP-NEW|guid-new"
    assert sa.load_settings()["agent_id"] == s["agent_id"]                  # and keeps it from then on
    f.write_text(json.dumps({"agent_id": "pc-222", "pc_name": "Ace"}), encoding="utf-8")      # from an older scraper: no machine yet
    s = sa.load_settings()
    assert s["agent_id"] != "pc-222" and s["pc_name"] == "Ace"                 # a new ID, but the name someone chose stays
