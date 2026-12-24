"""The shared app API under v2's prefix (thermostart/ui/app_api.py).

The behaviour of the views is tested in test_v3.py; this checks that v2 gets the
same answers, and that v2's page carries the full model.
"""

import json
import re

import pytest

from thermostart.tests.test_v3 import Base as _Base


class TestAppApi(_Base):
    def setup_method(self):
        super().setup_method()
        self._login()

    @pytest.mark.parametrize("path", ["model", "locations", "history?range=24h"])
    def test_same_as_v3(self, path):
        self._poll()
        v2 = self.client.get(f"/ui/v2/api/{path}").get_json()
        v3 = self.client.get(f"/ui/v3/api/{path}").get_json()
        for answer in (v2, v3):
            answer.get("live", {}).pop("now", None)
        assert v2 == v3

    def test_live(self):
        self._poll(hv=1)
        data = self.client.get("/ui/v2/api/live").get_json()
        assert data["online"] is True
        assert data["hv"] == 1

    def test_moments_off_without_logging(self):
        self._set(log_opentherm=False)
        data = self.client.get("/ui/v2/api/moments").get_json()
        assert data == {"available": False, "events": []}

    def test_city(self):
        response = self.client.put("/ui/v2/api/account", json={"location_id": 2})
        assert response.get_json()["location"]["city"] == "Amsterdam"
        assert self._get("location_id", "password") == (2, "pwd")
        response = self.client.put("/ui/v2/api/account", json={"location_id": 999})
        assert response.status_code == 400

    def test_other_time_zone_resends_the_exceptions(self):
        from thermostart import db
        from thermostart.models import Location

        with self.app.app_context():
            db.session.add(
                Location(
                    id=3,
                    country="United Kingdom",
                    city="London",
                    latitude=51.5,
                    longitude=-0.1,
                    timezone="Europe/London",
                )
            )
            db.session.commit()
        block = {
            "start": [2026, 11, 24, 15, 0],
            "end": [2026, 11, 24, 19, 0],
            "temperature": "home",
        }
        self._set(exceptions=[block], cal_synced=True)
        self.client.put("/ui/v2/api/account", json={"location_id": 2})
        assert self._get("cal_synced") == (True,)
        self.client.put("/ui/v2/api/account", json={"location_id": 3})
        assert self._get("cal_synced") == (False,)

    def test_page_has_the_full_model(self, monkeypatch):
        monkeypatch.setattr(
            "thermostart.ui.routes._read_vite_manifest", lambda: ("main.js", [])
        )
        html = self.client.get("/ui/v2").get_data(as_text=True)
        state = json.loads(re.search(r"__INITIAL_STATE__ = (.*);", html).group(1))
        assert state["live"]["boiler_mode"] == "opentherm"
        assert state["location"]["city"] == "Voorthuizen"
        assert "capabilities" in state

    @pytest.mark.parametrize("path", ["model", "live", "moments", "locations"])
    def test_needs_a_login(self, path):
        client = self.app.test_client()
        assert client.get(f"/ui/v2/api/{path}").status_code in (302, 401)
