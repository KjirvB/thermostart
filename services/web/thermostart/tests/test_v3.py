"""Server changes for the v3 app (no database migration).

Covers the live state (presence, boiler mode, capability map, faults), holds,
validation of saves, the resync fixes, the weather guard, batched retention
cleanup and the v3 endpoints.
"""

import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import pytest

from thermostart import create_app
from thermostart.ts import live, pending

WEEK = [
    {"start": [0, 6, 45], "temperature": "home"},
    {"start": [0, 20, 30], "temperature": "pause"},
]
PROGRAMS = {
    "anti_freeze": 50,
    "comfort": 190,
    "home": 185,
    "not_home": 150,
    "pause": 160,
}
OK_OT = {
    "ot0": "0x0000",
    "ot1": "0x2800",
    "ot3": "0x0100",
    "ot17": "0x0000",
    "ot18": "0x01b3",
    "ot19": "0x0000",
    "ot25": "0x2d00",
    "ot26": "0x0000",
    "ot27": "0xdead",
    "ot28": "0x2400",
    "ot34": "0xdead",
    "ot56": "0x3c00",
    "ot125": "0xdead",
}


class Base:
    def setup_method(self):
        from thermostart import db
        from thermostart.models import Device, Location

        live.reset()
        pending.reset()
        self.app = create_app()
        self.app.config.update(
            {
                "TESTING": True,
                "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
                "WTF_CSRF_ENABLED": False,
            }
        )
        with self.app.app_context():
            db.create_all()
            db.session.add_all(
                [
                    Location(
                        id=1,
                        country="Netherlands",
                        city="Voorthuizen",
                        latitude=52.18,
                        longitude=5.6,
                        timezone="Europe/Amsterdam",
                    ),
                    Location(
                        id=2,
                        country="Netherlands",
                        city="Amsterdam",
                        latitude=52.37,
                        longitude=4.89,
                        timezone="Europe/Amsterdam",
                    ),
                ]
            )
            device = Device(hardware_id="dev1", password="pwd")
            device.location_id = 1
            device.standard_week = WEEK
            device.predefined_temperatures = dict(PROGRAMS)
            device.dhw_programs = {"home": 0, "pause": 0}
            device.cal_synced = True
            device.ui_synced = True
            device.ui_source = "api_temperature_setter"
            device.cal_version = 100
            device.hw = 4
            device.oo = 1
            device.source = 3
            device.target_temperature = 185
            device.room_temperature = 180
            device.outside_temperature = 80
            device.outside_temperature_timestamp = int(time.time())
            device.log_opentherm = True
            device.log_retention_days = 0
            db.session.add(device)
            db.session.commit()
        self.client = self.app.test_client()

    def teardown_method(self):
        from thermostart import db

        live.reset()
        pending.reset()
        with self.app.app_context():
            db.drop_all()

    def _device(self):
        from thermostart import db
        from thermostart.models import Device

        return db.session.get(Device, "dev1")

    def _set(self, **fields):
        from thermostart import db

        with self.app.app_context():
            device = self._device()
            for key, value in fields.items():
                setattr(device, key, value)
            db.session.commit()

    def _get(self, *names):
        with self.app.app_context():
            device = self._device()
            return tuple(getattr(device, name) for name in names)

    def _poll(self, **params):
        from thermostart.ts.utils import decrypt_request, encrypt_response

        params = {
            "pv": 180,
            "hw": 4,
            "fw": 30040144,
            "ts": int(time.time()),
            "cv": 100,
            "src": 3,
            "sv": 185,
            "csv": 185,
            "oo": 1,
            "otime": 6,
            "hv": 0,
            **OK_OT,
            **params,
        }
        params = {k: v for k, v in params.items() if v is not None}
        payload = encrypt_response(urlencode(params), "pwd").decode().upper()
        response = self.client.get("/api", query_string=f"x_dev1_{payload}")
        assert response.status_code == 200, response.data
        return decrypt_request(response.data.decode().upper(), "pwd")

    def _login(self):
        self.client.post("/login", data={"hardware_id": "dev1", "password": "pwd"})


# ── live state ──


class TestLiveState:
    def test_parse_hlp(self):
        hlp = live.parse_hlp("Tb=56.0_BE=0_SC=0_ID5=dead_tr=42_ctl=WAIT_ID14=0000")
        assert hlp["Tb"] == "56.0"
        assert hlp["BE"] == "0"
        assert hlp["ctl"] == "WAIT"
        assert live.parse_hlp("Tb=1.0 BE=3")["BE"] == "3"
        assert live.parse_hlp(None) == {}

    def test_fault(self):
        state = live.DeviceLive()
        assert state.fault() is None
        state.observe({"hlp": ["Tb=56.0_BE=0_ID5=dead_ctl=MOD2"]})
        assert state.fault() == {
            "boiler_error": 0,
            "id5": None,
            "control": "MOD2",
            "boiler_water": 56.0,
        }

    def test_capabilities_need_enough_polls(self):
        state = live.DeviceLive()
        for _ in range(live.MIN_OBSERVATIONS - 1):
            state.observe_ot(OK_OT)
        assert set(state.capabilities().values()) == {"unknown"}
        state.observe_ot(OK_OT)
        caps = state.capabilities()
        assert caps["ot27"] == "no"  # 0xdead: not supported
        assert caps["ot125"] == "no"
        assert caps["ot25"] == "yes"
        assert caps["ot18"] == "yes"
        assert caps["ot26"] == "zero"  # a temperature that is always 0
        assert caps["ot19"] == "unknown"  # flow is 0 whenever no tap runs
        assert caps["ot0"] == "yes"  # flags can be 0

    def test_modulation_zero_only_judged_with_the_flame_on(self):
        state = live.DeviceLive()
        for _ in range(40):
            state.observe_ot(OK_OT)  # flame off
        assert state.capabilities()["ot17"] == "unknown"
        for _ in range(live.MIN_FLAME_POLLS):
            state.observe_ot({**OK_OT, "ot0": "0x000a"})  # flame + CH on
        assert state.capabilities()["ot17"] == "zero"
        state.observe_ot({**OK_OT, "ot0": "0x000a", "ot17": "0x2500"})
        assert state.capabilities()["ot17"] == "yes"

    @pytest.mark.parametrize(
        "oo, otime, expected",
        [
            (None, None, "detecting"),
            (-1, 6, "detecting"),
            (0, 6, "onoff"),
            (1, 6, "opentherm"),
            (1, 500, "lost"),
        ],
    )
    def test_boiler_mode(self, oo, otime, expected):
        state = live.DeviceLive()
        tsreq = {}
        if oo is not None:
            tsreq["oo"] = [str(oo)]
        if otime is not None:
            tsreq["otime"] = [str(otime)]
        state.observe(tsreq)
        assert state.boiler_mode(None) == expected

    def test_boiler_mode_lost_when_ot0_stays_dead(self):
        state = live.DeviceLive()
        state.observe({"oo": ["1"], "otime": ["6"]})
        for _ in range(3):
            state.observe_ot({**OK_OT, "ot0": "0xdead"})
        assert state.boiler_mode(1) == "lost"
        state.observe_ot(OK_OT)
        assert state.boiler_mode(1) == "opentherm"

    def test_stored_oo_used_until_reported(self):
        state = live.DeviceLive()
        assert state.boiler_mode(0) == "onoff"
        assert state.boiler_mode(None) == "detecting"

    def test_online(self):
        state = live.DeviceLive()
        assert state.online() is None
        state.observe({}, now=1000)
        assert state.online(now=1000 + live.OFFLINE_SECONDS - 1) is True
        assert state.online(now=1000 + live.OFFLINE_SECONDS) is False


class TestPollRecordsLiveState(Base):
    def test_poll_updates_live_state(self):
        self._poll(hv=1, hlp="Tb=40.0_BE=0_ctl=ON1")
        state = live.get("dev1")
        assert state.last_seen is not None
        assert state.hv == 1
        assert state.cv == 100
        assert state.fault()["control"] == "ON1"

    def test_calendar_ack_follows_reported_version(self):
        from thermostart.ts.routes import live_payload

        self._set(cal_synced=False)
        reply = self._poll(cv=100)
        assert "<CAL>v0065" in reply
        with self.app.app_context():
            payload = live_payload(self._device())
        assert payload["cal_synced"] is True
        assert payload["cal_acked"] is False  # sent, not confirmed yet
        assert payload["synced"] is False
        self._poll(cv=101)
        with self.app.app_context():
            payload = live_payload(self._device())
        assert payload["cal_acked"] is True
        assert payload["synced"] is True


# ── weather ──


class TestWeather(Base):
    def test_no_key_no_call(self, monkeypatch):
        import thermostart.ts.routes as routes

        monkeypatch.setattr(routes, "TOMORROW_APIKEY", "")
        monkeypatch.setattr(
            routes.requests, "request", lambda *a, **k: pytest.fail("called")
        )
        self._set(outside_temperature_timestamp=0)
        reply = self._poll()
        assert "<BVSET>" not in reply

    def test_failed_call_does_not_break_the_poll(self, monkeypatch):
        import thermostart.ts.routes as routes

        def boom(*args, **kwargs):
            raise routes.requests.ConnectionError("down")

        monkeypatch.setattr(routes, "TOMORROW_APIKEY", "key")
        monkeypatch.setattr(routes.requests, "request", boom)
        self._set(outside_temperature_timestamp=0, cal_synced=False)
        reply = self._poll()
        assert "<CAL>" in reply  # the calendar still reaches the thermostat
        assert "<BVSET>" not in reply
        (stamp,) = self._get("outside_temperature_timestamp")
        # retried in about 10 minutes, not on every poll
        assert time.time() - 3600 < stamp < time.time() - 2900


# ── retention ──


class TestRetentionBatches(Base):
    def test_cleanup_deletes_in_batches(self, monkeypatch):
        import thermostart.ts.routes as routes
        from thermostart import db
        from thermostart.models import ParsedMessage

        monkeypatch.setattr(routes, "RETENTION_BATCH", 50)
        old = datetime.utcnow() - timedelta(days=30)
        with self.app.app_context():
            db.session.add_all(
                ParsedMessage(device_hardware_id="dev1", timestamp=old)
                for _ in range(120)
            )
            db.session.commit()
        self._set(log_retention_days=7, log_opentherm=False)

        def count():
            with self.app.app_context():
                return ParsedMessage.query.filter(
                    ParsedMessage.timestamp < datetime.utcnow() - timedelta(days=7)
                ).count()

        self._poll()
        assert count() == 70
        self._poll()
        self._poll()
        assert count() == 0


# ── validation ──


class TestPutValidation(Base):
    @pytest.mark.parametrize(
        "body",
        [
            {"target_temperature": 4.9},
            {"target_temperature": 30.5},
            {"target_temperature": "warm"},
            {"predefined_temperatures": {"home": "185"}},
            {"predefined_temperatures": {"home": 1000}},
            {"predefined_temperatures": {"home": 40}},
            {"predefined_temperatures": []},
            {"standard_week": [{"start": [0, 24, 0], "temperature": "home"}]},
            {"standard_week": [{"start": [7, 6, 0], "temperature": "home"}]},
            {"standard_week": [{"start": [0, 6, 0], "temperature": "sauna"}]},
            {"standard_week": "home"},
            {
                "exceptions": [
                    {
                        "start": [2026, 11, 24, 12, 0],
                        "end": [2026, 11, 24, 11, 0],
                        "temperature": "comfort",
                    }
                ]
            },
            {
                "exceptions": [
                    {
                        "start": [2026, 12, 24, 12, 0],
                        "end": [2026, 12, 25, 11, 0],
                        "temperature": "comfort",
                    }
                ]
            },
            {"dhw_programs": {"home": 2}},
            [1, 2],
        ],
    )
    def test_rejected_and_nothing_changes(self, body):
        before = self._get("predefined_temperatures", "standard_week", "exceptions")
        response = self.client.put("/thermostat/dev1", json=body)
        assert response.status_code == 400
        assert (
            self._get("predefined_temperatures", "standard_week", "exceptions")
            == before
        )

    def test_accepted(self):
        response = self.client.put(
            "/thermostat/dev1",
            json={
                "target_temperature": 20.5,
                "exceptions": [
                    {
                        "start": [2026, 11, 24, 0, 0],
                        "end": [2026, 11, 24, 24, 0],
                        "temperature": "comfort",
                        "description": "Christmas eve",
                    }
                ],
                "dhw_programs": {"home": "1", "pause": True},
            },
        )
        assert response.status_code == 200
        assert self._get("target_temperature") == (205,)

    def test_programs_are_merged(self):
        response = self.client.put(
            "/thermostat/dev1", json={"predefined_temperatures": {"home": 190}}
        )
        assert response.status_code == 200
        (programs,) = self._get("predefined_temperatures")
        assert programs == {**PROGRAMS, "home": 190}


# ── resync ──


class TestResync(Base):
    def test_schedule_save_does_not_replay_the_last_command(self):
        response = self.client.put(
            "/thermostat/dev1",
            json={
                "standard_week": WEEK + [{"start": [5, 8, 0], "temperature": "home"}]
            },
        )
        assert response.status_code == 200
        assert self._get("ui_synced", "cal_synced") == (True, False)
        reply = self._poll()
        assert "<CAL>" in reply
        assert "<SVSET>" not in reply
        assert "<PAUSE>" not in reply

    def test_settings_ride_along_with_a_pending_setpoint(self):
        self._login()
        assert (
            self.client.put(
                "/thermostat/dev1", json={"target_temperature": 20}
            ).status_code
            == 200
        )
        response = self.client.put(
            "/ui/v2/api/settings", json={"dim": 50, "locale": "nl-NL"}
        )
        assert response.status_code == 200
        assert self._get("ui_source", "dim") == ("api_temperature_setter", 50)
        reply = self._poll()
        assert "<INIT><SRC>2</SRC><LOCALE>nl-NL</LOCALE></INIT>" in reply
        assert "<SVSET><VAL>200</VAL>" in reply
        assert "<DIM>50</DIM>" in reply
        assert pending.settings_pending("dev1") is False
        # and the next setpoint goes alone again
        self.client.put("/thermostat/dev1", json={"target_temperature": 19})
        reply = self._poll(src=2, csv=200, sv=200)
        assert "<DIM>" not in reply
        assert "<INIT><SRC>2</SRC></INIT>" in reply

    def test_settings_alone_still_resync(self):
        self._login()
        self.client.put("/ui/v2/api/settings", json={"sl": 0})
        assert self._get("ui_source", "ui_synced", "cal_synced") == (
            "v2-settings",
            False,
            True,
        )
        reply = self._poll()
        assert "<SL>0</SL>" in reply
        assert "<SVSET>" not in reply


class TestSettingsValidation(Base):
    def setup_method(self):
        super().setup_method()
        self._login()

    @pytest.mark.parametrize(
        "body",
        [
            {"ta": 30},
            {"dim": 101},
            {"sl": 3},
            {"sd": 2},
            {"port": 0},
            {"locale": "x" * 11},
            {"log_retention_days": -1},
            {"log_opentherm": "maybe"},
            {"ta": True},
        ],
    )
    def test_out_of_range(self, body):
        assert self.client.put("/ui/v2/api/settings", json=body).status_code == 400

    def test_real_bool_parsing(self):
        response = self.client.put(
            "/ui/v2/api/settings", json={"log_opentherm": "false"}
        )
        assert response.status_code == 200
        assert self._get("log_opentherm") == (False,)

    def test_unchanged_values_are_not_resent(self):
        (dim,) = self._get("dim")
        response = self.client.put("/ui/v2/api/settings", json={"dim": dim})
        assert response.get_json() == {}
        assert self._get("ui_synced") == (True,)

    def test_server_only_settings_do_not_resync(self):
        self.client.put("/ui/v2/api/settings", json={"log_retention_days": 30})
        assert self._get("ui_synced", "log_retention_days") == (True, 30)


# ── holds ──


class TestHolds(Base):
    def setup_method(self):
        super().setup_method()
        self._login()

    def test_hold_for_hours_starts_an_override(self):
        response = self.client.put(
            "/ui/v3/api/hold", json={"kind": "hours", "hours": 3, "setpoint": 20}
        )
        assert response.status_code == 200
        hold = response.get_json()["hold"]
        assert hold["kind"] == "hours"
        assert hold["setpoint"] == 200
        assert 3 * 3600 - 5 < hold["until"] - time.time() <= 3 * 3600
        assert self._get("source", "target_temperature", "ui_synced") == (2, 200, False)
        assert "<SVSET><VAL>200</VAL>" in self._poll()

    def test_schedule_switch_is_overruled_while_the_hold_runs(self):
        self.client.put("/ui/v3/api/hold", json={"kind": "forever", "setpoint": 20})
        self._poll()  # sends the setpoint
        self._poll(src=2, csv=200, sv=200)
        # 20:30: the thermostat switches to the schedule
        self._poll(src=3, csv=160, sv=200)
        assert self._get("source", "target_temperature", "ui_synced") == (2, 200, False)
        reply = self._poll(src=3, csv=160, sv=200)
        assert "<INIT><SRC>2</SRC></INIT><SVSET><VAL>200</VAL>" in reply
        # That request still reported src 3 (built before the reply): the
        # setpoint is sent once, not queued again.
        assert self._get("ui_synced") == (True,)
        self._poll(src=2, csv=200, sv=200)
        assert self._get("ui_synced", "source") == (True, 2)

    def test_expired_hold_goes_back_to_the_schedule(self):
        self.client.put(
            "/ui/v3/api/hold", json={"kind": "hours", "hours": 1, "setpoint": 20}
        )
        self._poll()
        live.get("dev1").hold["until"] = time.time() - 1
        self._poll(src=2, csv=200, sv=200)
        assert live.get("dev1").hold is None
        assert self._get("source", "ui_source", "ui_synced") == (
            3,
            "api_pause_button",
            False,
        )
        assert "<PAUSE>0</PAUSE><INIT><SRC>3</SRC></INIT>" in self._poll(src=2, csv=200)

    def test_wall_unit_change_ends_the_hold(self):
        self.client.put("/ui/v3/api/hold", json={"kind": "forever", "setpoint": 20})
        self._poll()
        self._poll(src=1, csv=210, sv=210)
        assert live.get("dev1").hold is None

    def test_pause_and_back_to_schedule_end_the_hold(self):
        self.client.put("/ui/v3/api/hold", json={"kind": "forever", "setpoint": 20})
        self.client.post("/thermostat/dev1/pause")
        assert live.get("dev1").hold is None
        self.client.put("/ui/v3/api/hold", json={"kind": "forever", "setpoint": 20})
        self.client.post("/thermostat/dev1/unpause")
        assert live.get("dev1").hold is None

    def test_new_setpoint_keeps_the_hold(self):
        self.client.put("/ui/v3/api/hold", json={"kind": "forever", "setpoint": 20})
        self.client.put("/thermostat/dev1", json={"target_temperature": 21})
        assert live.get("dev1").hold["setpoint"] == 210

    def test_next_clears(self):
        self.client.put("/ui/v3/api/hold", json={"kind": "forever"})
        self.client.put("/ui/v3/api/hold", json={"kind": "next"})
        assert live.get("dev1").hold is None

    @pytest.mark.parametrize(
        "body",
        [
            {"kind": "always"},
            {"kind": "hours"},
            {"kind": "hours", "hours": 25},
            {"kind": "forever", "setpoint": 31},
        ],
    )
    def test_invalid(self, body):
        assert self.client.put("/ui/v3/api/hold", json=body).status_code == 400

    def test_needs_login(self):
        self.client.get("/logout")
        response = self.client.put("/ui/v3/api/hold", json={"kind": "next"})
        assert response.status_code == 302


# ── v3 endpoints ──


class TestV3Endpoints(Base):
    def setup_method(self):
        super().setup_method()
        self._login()

    def test_model(self):
        self._poll()
        data = self.client.get("/ui/v3/api/model").get_json()
        assert data["hardware_id"] == "dev1"
        assert data["location"]["city"] == "Voorthuizen"
        assert data["location"]["timezone"] == "Europe/Amsterdam"
        assert data["live"]["online"] is True
        assert data["live"]["boiler_mode"] == "opentherm"
        assert data["capabilities"]["ot27"] == "unknown"  # one poll is not enough
        assert data["predefined_temperatures"]["home"] == 185

    def test_capabilities_seeded_from_stored_messages(self):
        from thermostart import db
        from thermostart.models import ParsedMessage

        with self.app.app_context():
            db.session.add_all(
                ParsedMessage(device_hardware_id="dev1", **OK_OT) for _ in range(25)
            )
            db.session.commit()
        caps = self.client.get("/ui/v3/api/model").get_json()["capabilities"]
        assert caps["ot27"] == "no"
        assert caps["ot25"] == "yes"

    def test_live(self):
        self._poll(hv=1)
        data = self.client.get("/ui/v3/api/live").get_json()
        assert data["hv"] == 1
        assert data["synced"] is True

    def test_locations(self):
        countries = self.client.get("/ui/v3/api/locations").get_json()["countries"]
        assert countries == ["Netherlands"]
        cities = self.client.get("/ui/v3/api/locations?country=Netherlands").get_json()[
            "cities"
        ]
        assert [c["city"] for c in cities] == ["Amsterdam", "Voorthuizen"]

    def test_account_changes_city_without_password(self):
        response = self.client.put("/ui/v3/api/account", json={"location_id": 2})
        assert response.status_code == 200
        assert response.get_json()["location"]["city"] == "Amsterdam"
        assert self._get(
            "location_id", "outside_temperature_timestamp", "password"
        ) == (2, 0, "pwd")

    @pytest.mark.parametrize("body", [{}, {"location_id": 999}, {"location_id": "x"}])
    def test_account_invalid(self, body):
        assert self.client.put("/ui/v3/api/account", json=body).status_code == 400

    def test_switch_to_v3(self):
        response = self.client.get("/ui/switch?to=v3")
        assert "ui_version=v3" in response.headers["Set-Cookie"]
        response = self.client.get("/ui")
        assert response.status_code == 302
        assert response.headers["Location"].endswith("/ui/v3")

    def test_history_alias(self):
        assert self.client.get("/ui/v3/api/history?range=24h").status_code == 200

    def test_moments_off_without_logging(self):
        self._set(log_opentherm=False)
        assert self.client.get("/ui/v3/api/moments").get_json() == {
            "available": False,
            "events": [],
        }


# ── notable moments ──


def _rows(start, minutes, pv, csv, src=3, burn=None, onoff=False):
    """One row per 30 s; pv/csv/burn may be callables of the minute index.

    burn (bool) adds the boiler state: OpenTherm rows carry ot0 with the flame
    bit, on/off rows (onoff=True) carry hv.
    """
    rows = []
    for i in range(minutes * 2):
        minute = i // 2
        row = (
            start + timedelta(seconds=30 * i),
            pv(minute) if callable(pv) else pv,
            csv(minute) if callable(csv) else csv,
            src,
        )
        if burn is not None:
            on = burn(minute) if callable(burn) else burn
            if onoff:
                row += (None, 1 if on else 0, 0)
            else:
                row += ("0x010a" if on else "0x0100", 0, 1)
        rows.append(row)
    return rows


class TestMoments:
    def test_warm_up(self):
        from thermostart.ui.app_api import compute_moments

        start = datetime(2026, 12, 10, 5, 0)
        # 06:45 local = 05:45 UTC; setpoint 16 -> 18.5; the room needs 52 minutes
        rows = _rows(
            start,
            180,
            pv=lambda m: 158 if m < 45 else min(185, 158 + (m - 45) * 27 // 52),
            csv=lambda m: 160 if m < 45 else 185,
        )
        result = compute_moments(rows, PROGRAMS)
        kinds = [e["kind"] for e in result["events"]]
        assert kinds == ["heating_started", "reached"]
        started, reached = result["events"]
        assert started["program"] == "home"
        assert started["setpoint"] == 18.5
        assert started["room"] == 15.8
        assert 50 <= reached["minutes"] <= 52
        assert result["coolest"]["room"] == 15.8

    def test_not_reached_before_the_next_change(self):
        from thermostart.ui.app_api import compute_moments

        start = datetime(2026, 12, 10, 5, 0)
        rows = _rows(
            start,
            120,
            pv=lambda m: 160 + min(m, 60) // 10,
            csv=lambda m: 160 if m < 10 else (190 if m < 70 else 160),
        )
        events = compute_moments(rows, PROGRAMS)["events"]
        assert [e["kind"] for e in events] == ["heating_started", "not_reached"]
        assert events[1]["best"] == 16.6
        assert events[0]["program"] == "comfort"

    def test_no_warm_up_when_the_room_is_already_warm(self):
        from thermostart.ui.app_api import compute_moments

        start = datetime(2026, 12, 10, 14, 0)
        rows = _rows(start, 60, pv=198, csv=lambda m: 190 if m < 30 else 195)
        assert compute_moments(rows, PROGRAMS)["events"] == []

    def test_overshoot_decay_is_not_flagged(self):
        """The old rule's main false alarm: the room coming back down after a
        burn overshoots (19.5 -> 18.5 in 30 minutes, burner off)."""
        from thermostart.ui.app_api import compute_moments

        start = datetime(2026, 12, 10, 13, 0)
        rows = _rows(
            start, 120, pv=lambda m: max(185, 195 - m // 3), csv=185, burn=False
        )
        result = compute_moments(rows, PROGRAMS)
        assert result["events"] == []
        assert result["brief_dips"] == 0

    def test_cold_despite_heating(self):
        from thermostart.ui.app_api import compute_moments

        start = datetime(2026, 12, 10, 9, 0)
        # setpoint 18.5 all along; from minute 70 the room sits at 17.2 for
        # 30 minutes while the boiler burns
        rows = _rows(
            start,
            120,
            pv=lambda m: 172 if 70 <= m < 100 else 185,
            csv=185,
            burn=lambda m: m >= 65,
        )
        events = compute_moments(rows, PROGRAMS)["events"]
        assert [e["kind"] for e in events] == ["cold_despite_heating"]
        cold = events[0]
        assert (
            cold["t"]
            == (start + timedelta(minutes=70)).replace(tzinfo=timezone.utc).timestamp()
        )
        assert cold["minutes"] == 30
        assert cold["setpoint"] == 18.5
        assert cold["room"] == 17.2

    def test_on_off_boiler_uses_hv(self):
        from thermostart.ui.app_api import compute_moments

        start = datetime(2026, 12, 10, 9, 0)
        rows = _rows(
            start,
            120,
            pv=lambda m: 172 if m >= 70 else 185,
            csv=185,
            burn=True,
            onoff=True,
        )
        kinds = [e["kind"] for e in compute_moments(rows, PROGRAMS)["events"]]
        assert kinds == ["cold_despite_heating"]

    @pytest.mark.parametrize(
        "burn, csv",
        [
            (False, 185),  # the boiler doesn't burn: no heat is lost
            (lambda m: m % 4 == 0, 185),  # burns only a quarter of the time
            (True, lambda m: 160 if m < 50 else 185),  # setpoint raised 20 min before
        ],
    )
    def test_not_cold_despite_heating(self, burn, csv):
        from thermostart.ui.app_api import compute_moments

        start = datetime(2026, 12, 10, 9, 0)
        rows = _rows(
            start, 100, pv=lambda m: 172 if m >= 70 else 185, csv=csv, burn=burn
        )
        assert compute_moments(rows, PROGRAMS)["events"] == []

    def test_at_most_one_cold_event_per_two_hours(self):
        from thermostart.ui.app_api import compute_moments

        start = datetime(2026, 12, 10, 6, 0)
        cold = (
            lambda m: (70 <= m < 95) or (130 <= m < 160) or (260 <= m < 290)
        )  # noqa: E731
        rows = _rows(
            start, 300, pv=lambda m: 172 if cold(m) else 185, csv=185, burn=True
        )
        events = compute_moments(rows, PROGRAMS)["events"]
        starts = [round((e["t"] - events[0]["t"]) / 60) for e in events]
        assert starts == [0, 190]

    def test_brief_dips_are_counted_not_flagged(self):
        """An outside door: 18.0 -> 17.0 in four minutes, back within ten."""
        from thermostart.ui.app_api import compute_moments

        def pv(m):
            for at in (60, 120):
                if at <= m < at + 10:
                    return (
                        180 - min(m - at, 4) * 25 // 10
                        if m - at < 5
                        else 172 + (m - at - 5) * 2
                    )
            return 180

        start = datetime(2026, 12, 10, 7, 0)
        result = compute_moments(_rows(start, 180, pv=pv, csv=180, burn=True), PROGRAMS)
        assert result["events"] == []
        assert result["brief_dips"] == 2

    def test_empty(self):
        from thermostart.ui.app_api import compute_moments

        assert compute_moments([], PROGRAMS) == {
            "events": [],
            "coolest": None,
            "warmest": None,
            "brief_dips": 0,
        }


class TestAutologinNext:
    def test_autologin_follows_next(self, monkeypatch):
        from thermostart import db
        from thermostart.config import Config
        from thermostart.models import Device, Location

        monkeypatch.setattr(Config, "AUTOLOGIN_USERNAME", "dev1")
        monkeypatch.setattr(Config, "AUTOLOGIN_PASSWORD", "pwd")
        app = create_app()
        app.config.update(
            {"TESTING": True, "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:"}
        )
        with app.app_context():
            db.create_all()
            db.session.add(
                Location(
                    id=3145,
                    country="Netherlands",
                    city="Amsterdam",
                    timezone="Europe/Amsterdam",
                )
            )
            db.session.commit()
        client = app.test_client()
        response = client.get("/login?next=/ui/v3")
        assert response.headers["Location"].endswith("/ui/v3")
        response = client.get("/login?next=//evil.example")
        assert response.headers["Location"].endswith("/ui")
        with app.app_context():
            db.drop_all()


class TestPauseResumeShowAtOnce(Base):
    def test_pause_shows_the_pause_temperature(self):
        self._set(pause_setpoint=165, target_temperature=200, source=2)
        self.client.post("/thermostat/dev1/pause")
        assert self._get("source", "target_temperature") == (5, 165)

    def test_back_to_schedule_shows_the_scheduled_temperature(self, monkeypatch):
        from thermostart.models import Device

        self._set(target_temperature=210, source=2)
        monkeypatch.setattr(
            Device, "get_std_week_predefined_label", lambda self, now: "pause"
        )
        self.client.post("/thermostat/dev1/unpause")
        assert self._get("source", "target_temperature") == (3, 160)
        # the reply still only switches the source; no setpoint is sent
        reply = self._poll(src=2, csv=210, sv=210)
        assert "<PAUSE>0</PAUSE><INIT><SRC>3</SRC></INIT>" in reply
        assert "<SVSET>" not in reply
