"""Server fixes for the v2 and classic UIs and the HTTP API (no database migration).

Covers validation of saves, the resync fixes (no replayed commands, settings
sent along with a pending command), the classic UI's save, the weather guard,
batched retention cleanup, autologin's next and Pause/back to schedule showing
the new setpoint at once.
"""

import time
from datetime import datetime, timedelta
from urllib.parse import urlencode

import pytest

from thermostart import create_app
from thermostart.ts import pending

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
        response = client.get("/login?next=/ui/v2")
        assert response.headers["Location"].endswith("/ui/v2")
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


# ── classic UI save (socket "store-thermostat") ──


class TestClassicSave(Base):
    def setup_method(self):
        super().setup_method()
        from thermostart.events import socketio

        self._login()
        self.socket = socketio.test_client(self.app, flask_test_client=self.client)
        assert self.socket.is_connected()

    def teardown_method(self):
        self.socket.disconnect()
        super().teardown_method()

    def _model(self, **changes):
        """The whole model, as the classic UI sends it."""
        fields = (
            "exceptions predefined_temperatures predefined_labels standard_week "
            "dhw_programs ta dim sl sd locale host port source target_temperature "
            "log_opentherm log_retention_days ui_synced ui_source"
        ).split()
        model = dict(zip(fields, self._get(*fields)))
        model["exceptions"] = model["exceptions"] or []
        model["predefined_labels"] = model["predefined_labels"] or {}
        return {**model, **changes}

    def _store(self, **changes):
        self.socket.emit("store-thermostat", self._model(**changes))

    def test_schedule_edit_does_not_replay_the_last_command(self):
        # The classic model still says ui_synced=False after its last pause.
        self._store(
            standard_week=WEEK + [{"start": [5, 8, 0], "temperature": "home"}],
            ui_synced=False,
            ui_source="pause_button",
        )
        assert self._get("ui_synced", "cal_synced") == (True, False)
        reply = self._poll()
        assert "<CAL>" in reply
        assert "<PAUSE>" not in reply
        assert "<INIT>" not in reply

    def test_pause_is_sent(self):
        self._store(
            source=5, target_temperature=160, ui_synced=False, ui_source="pause_button"
        )
        assert self._get("source", "ui_synced", "cal_synced") == (5, False, True)
        reply = self._poll()
        assert "<PAUSE>1</PAUSE><INIT><SRC>5</SRC></INIT>" in reply
        assert "<CAL>" not in reply

    def test_setpoint_is_sent(self):
        self._store(
            source=2,
            target_temperature=205,
            ui_synced=False,
            ui_source="direct_temperature_setter_up",
        )
        reply = self._poll()
        assert "<SVSET><VAL>205</VAL>" in reply

    def test_settings_change_resyncs_without_a_calendar(self):
        self._store(dim=40, ui_synced=False, ui_source="dim_toggle")
        assert self._get("dim", "ui_source", "ui_synced", "cal_synced") == (
            40,
            "dim_toggle",
            False,
            True,
        )
        reply = self._poll()
        assert "<DIM>40</DIM>" in reply
        assert "<CAL>" not in reply
        assert "<SVSET>" not in reply

    def test_settings_ride_along_with_a_pending_pause(self):
        self._store(
            source=5, target_temperature=160, ui_synced=False, ui_source="pause_button"
        )
        self._store(dim=40, ui_synced=False, ui_source="dim_toggle")
        assert self._get("ui_source") == ("pause_button",)
        reply = self._poll()
        assert "<PAUSE>1</PAUSE>" in reply
        assert "<DIM>40</DIM>" in reply

    def test_server_only_setting_sends_nothing(self):
        self._store(
            log_retention_days=30, ui_synced=False, ui_source="log_retention_days_input"
        )
        assert self._get("log_retention_days", "ui_synced", "cal_synced") == (
            30,
            True,
            True,
        )
