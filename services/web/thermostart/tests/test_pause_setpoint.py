"""The Pause setpoint and the "b" record in <CAL>.

The thermostat firmware (hw4, 30040144) parses three record types in <CAL>:
"s" (week block), "x" (exception) and "b" (pause: 3-digit setpoint in tenths
of a degree C + 1 hot-water digit). It always skips 5 characters after "b", and
a malformed <CAL> makes it erase its calendar, so the exact string matters.
"""

import re
import time
from datetime import datetime, timezone
from urllib.parse import urlencode

import pytest

from thermostart import create_app

# Output of _calendar_payload() for _schedule_device() before the "b" record
# was added (dev @ f44515b); the exceptions are Amsterdam time, sent as UTC. The
# s/x part must stay identical.
BASELINE_SCHEDULE = (
    "s106301851s122001600s407152151s723450500"
    "x6B2CFB306B2FC1581500Xx6B36DE706B382FF02151X"
)

CAL_RE = re.compile(r"^(s\d{9}|x[0-9A-F]{16}\d{4}X)*b\d{4}$")


def _schedule_device(device):
    device.standard_week = [
        {"start": [0, 6, 30], "temperature": "home"},
        {"start": [0, 22, 0], "temperature": "pause"},
        {"start": [3, 7, 15], "temperature": "comfort"},
        {"start": [6, 23, 45], "temperature": "anti_freeze"},
    ]
    device.exceptions = [
        {
            "start": [2026, 11, 24, 12, 0],
            "end": [2026, 11, 26, 14, 30],
            "temperature": "not_home",
        },
        {
            "start": [2027, 0, 1, 0, 0],
            "end": [2027, 0, 1, 24, 0],
            "temperature": "comfort",
        },
    ]
    device.predefined_temperatures = {
        "anti_freeze": 50,
        "comfort": 215,
        "home": 185,
        "not_home": 150,
        "pause": 160,
    }
    device.dhw_programs = {"home": 1, "comfort": "1", "pause": 0}


class TestPauseSetpoint:
    def setup_method(self):
        from thermostart import db
        from thermostart.models import Device, Location

        self.app = create_app()
        self.app.config.update(
            {"TESTING": True, "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:"}
        )
        with self.app.app_context():
            db.create_all()
            location = Location(
                id=1,
                country="NL",
                city="Amsterdam",
                latitude=52.37,
                longitude=4.89,
                timezone="Europe/Amsterdam",
            )
            device = Device(hardware_id="dev1", password="pwd")
            device.location_id = 1
            _schedule_device(device)
            db.session.add_all([location, device])
            db.session.commit()
        self.client = self.app.test_client()

    def teardown_method(self):
        from thermostart import db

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

    def _payload(self):
        from thermostart.ts.routes import _calendar_payload

        with self.app.app_context():
            return _calendar_payload(self._device())

    # ── <CAL> payload ──

    def test_new_device_defaults_to_firmware_fallback(self):
        with self.app.app_context():
            device = self._device()
            assert device.pause_setpoint == 50
            assert device.pause_dhw is False
        assert self._payload().endswith("b0500")

    def test_schedule_part_is_byte_identical_to_before(self):
        from thermostart.ts.routes import _schedule_payload

        with self.app.app_context():
            assert _schedule_payload(self._device()) == BASELINE_SCHEDULE
        assert self._payload() == BASELINE_SCHEDULE + "b0500"

    @pytest.mark.parametrize("server_offset", [0, -3600, 18000])
    @pytest.mark.parametrize(
        "start, end, utc_start, utc_end",
        [
            # winter: UTC+1
            (
                [2026, 11, 24, 15, 0],
                [2026, 11, 24, 19, 0],
                "2026-12-24T14:00",
                "2026-12-24T18:00",
            ),
            # summer: UTC+2, end at midnight written as hour 24
            (
                [2026, 6, 31, 18, 30],
                [2026, 6, 31, 24, 0],
                "2026-07-31T16:30",
                "2026-07-31T22:00",
            ),
            # over the change to summer time
            (
                [2027, 2, 27, 12, 0],
                [2027, 2, 28, 12, 0],
                "2027-03-27T11:00",
                "2027-03-28T10:00",
            ),
        ],
    )
    def test_exception_times_are_the_thermostats_not_the_servers(
        self, monkeypatch, server_offset, start, end, utc_start, utc_end
    ):
        monkeypatch.setattr(time, "timezone", server_offset)
        block = {"start": start, "end": end, "temperature": "comfort"}
        self._set(standard_week=[], exceptions=[block])
        sent = re.match(r"x([0-9A-F]{8})([0-9A-F]{8})2151X", self._payload())
        assert [
            datetime.fromtimestamp(int(value, 16), timezone.utc).strftime(
                "%Y-%m-%dT%H:%M"
            )
            for value in sent.groups()
        ] == [utc_start, utc_end]

    def test_exactly_one_full_pause_record_at_the_end(self):
        self._set(pause_setpoint=120, pause_dhw=True)
        payload = self._payload()

        assert CAL_RE.match(payload), payload
        assert payload.count("b") == 1
        assert payload.endswith("b1201")
        assert payload[: -len("b1201")] == BASELINE_SCHEDULE

    def test_pause_record_without_schedule(self):
        self._set(standard_week=[], exceptions=[], pause_setpoint=85)
        assert self._payload() == "b0850"

    @pytest.mark.parametrize(
        "stored, expected",
        [
            (None, "b0500"),
            (0, "b0500"),
            (49, "b0500"),
            (50, "b0500"),
            (51, "b0510"),
            (120, "b1200"),
            (200, "b2000"),
            (201, "b2000"),
            (999, "b2000"),
            (-30, "b0500"),
        ],
    )
    def test_pause_record_is_clamped_and_always_five_chars(self, stored, expected):
        from thermostart.models import Device
        from thermostart.ts.routes import _pause_record

        device = Device(hardware_id="x", password="y")
        device.pause_setpoint = stored
        device.pause_dhw = False
        record = _pause_record(device)
        assert record == expected
        assert len(record) == 5

    # ── public API ──

    def test_get_reports_pause_setting_in_celsius(self):
        self._set(pause_setpoint=125, pause_dhw=True)
        data = self.client.get("/thermostat/dev1?excludeSchedules=1").get_json()
        assert data["pause_setpoint"] == 12.5
        assert data["pause_dhw"] is True

    def test_put_pause_setting_marks_only_calendar_unsynced(self):
        self._set(cal_synced=True, ui_synced=True, ui_source="api_temperature_setter")

        response = self.client.put(
            "/thermostat/dev1", json={"pause_setpoint": 12.0, "pause_dhw": True}
        )

        assert response.status_code == 200
        assert response.text == "OK"
        with self.app.app_context():
            device = self._device()
            assert device.pause_setpoint == 120
            assert device.pause_dhw is True
            assert device.cal_synced is False
            # A UI resync would re-send <PAUSE>0</PAUSE>/<SVSET> and unpause.
            assert device.ui_synced is True
        assert self._payload().endswith("b1201")

    @pytest.mark.parametrize(
        "sent, stored",
        [(25, 200), (20.04, 200), (1, 50), (-5, 50), (7.26, 73), ("15.5", 155)],
    )
    def test_put_clamps_and_rounds(self, sent, stored):
        response = self.client.put("/thermostat/dev1", json={"pause_setpoint": sent})
        assert response.status_code == 200
        with self.app.app_context():
            assert self._device().pause_setpoint == stored

    @pytest.mark.parametrize(
        "body",
        [
            {"pause_setpoint": "warm"},
            {"pause_setpoint": None},
            {"pause_setpoint": "nan"},
            {"pause_setpoint": "inf"},
            {"pause_dhw": "yes"},
            {"pause_dhw": 2},
            {"pause_setpoint": 12.0, "pause_dhw": "1"},
            {"pause_setpoint": "warm", "target_temperature": 21.0},
        ],
    )
    def test_put_rejects_invalid_values_without_changing_anything(self, body):
        self._set(cal_synced=True, ui_synced=True, target_temperature=180)

        response = self.client.put("/thermostat/dev1", json=body)

        assert response.status_code == 400
        with self.app.app_context():
            device = self._device()
            assert device.pause_setpoint == 50
            assert device.pause_dhw is False
            assert device.target_temperature == 180
            assert device.cal_synced is True
            assert device.ui_synced is True

    def test_put_same_value_does_not_push_a_calendar(self):
        self._set(cal_synced=True, pause_setpoint=120, pause_dhw=True)

        response = self.client.put(
            "/thermostat/dev1", json={"pause_setpoint": 12.0, "pause_dhw": 1}
        )

        assert response.text == "Nothing to update"
        with self.app.app_context():
            assert self._device().cal_synced is True

    def test_predefined_temperatures_do_not_touch_pause_setting(self):
        self._set(pause_setpoint=120)
        self.client.put(
            "/thermostat/dev1",
            json={
                "predefined_temperatures": {
                    "anti_freeze": 70,
                    "comfort": 215,
                    "home": 185,
                    "not_home": 150,
                    "pause": 160,
                }
            },
        )
        with self.app.app_context():
            assert self._device().pause_setpoint == 120
        assert self._payload().endswith("b1200")

    # ── what the thermostat receives ──

    def _device_request(self, **params):
        from thermostart.ts.utils import decrypt_request, encrypt_response

        payload = encrypt_response(urlencode(params), "pwd").decode().upper()
        response = self.client.get("/api", query_string=f"x_dev1_{payload}")
        assert response.status_code == 200
        return decrypt_request(response.data.decode().upper(), "pwd")

    def test_api_reply_carries_pause_record_in_cal(self, monkeypatch):
        from thermostart.ts.utils import Source

        monkeypatch.setattr(time, "timezone", 0)
        now = int(time.time())
        self._set(
            cal_synced=False,
            cal_version=0x0624,
            ui_synced=True,
            hw=4,
            outside_temperature_timestamp=now,
            pause_setpoint=120,
        )

        reply = self._device_request(
            pv=200,
            src=Source.STD_WEEK.value,
            csv=185,
            hw=4,
            fw=30040144,
            ts=now,
        )

        cal = re.search(r"<CAL>(.*?)</CAL>", reply).group(1)
        assert cal == "v0625" + BASELINE_SCHEDULE + "b1200"
        assert "<PAUSE>" not in reply
        with self.app.app_context():
            device = self._device()
            assert device.cal_synced is True
            assert device.cal_version == 0x0625

    def test_thermostat_reporting_pause_setpoint_is_shown(self):
        """While paused the thermostat reports the stored value as csv."""
        from thermostart.ts.utils import Source

        now = int(time.time())
        self._set(
            source=Source.PAUSE.value,
            cal_synced=True,
            ui_synced=True,
            hw=4,
            outside_temperature_timestamp=now,
            pause_setpoint=120,
        )

        self._device_request(
            pv=200, src=Source.PAUSE.value, csv=120, hw=4, fw=30040144, ts=now
        )

        data = self.client.get("/thermostat/dev1").get_json()
        assert data["source_name"] == "PAUSE"
        assert data["target_temperature"] == 12.0

    @pytest.mark.parametrize(
        "source, source_name, target, preset",
        [("PAUSE", "PAUSE", 12.0, "none"), ("STD_WEEK", "EXCEPTION", 21.5, "comfort")],
    )
    def test_pause_goes_before_a_running_exception(
        self, source, source_name, target, preset
    ):
        from thermostart.ts.utils import Source

        year = datetime.now(timezone.utc).year
        self._set(
            source=Source[source].value,
            target_temperature=120,
            exceptions=[
                {
                    "start": [year - 1, 0, 1, 0, 0],
                    "end": [year + 1, 11, 31, 0, 0],
                    "temperature": "comfort",
                }
            ],
        )

        data = self.client.get("/thermostat/dev1").get_json()
        assert data["source_name"] == source_name
        assert data["target_temperature"] == target
        assert data["schedule_preset"] == preset


class TestThermostatModelPauseFields:
    def test_model_payload_has_pause_fields_in_tenths(self):
        from thermostart import db, fill_location_db
        from thermostart.models import Device

        app = create_app()
        app.config.update(
            {
                "TESTING": True,
                "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
                "WTF_CSRF_ENABLED": False,
            }
        )
        with app.app_context():
            db.create_all()
            fill_location_db(app)
            device = Device(hardware_id="dev1", password="pwd")
            device.location_id = 1
            device.pause_setpoint = 135
            device.pause_dhw = True
            db.session.add(device)
            db.session.commit()
        client = app.test_client()
        try:
            with client:
                client.post("/login", data={"hardware_id": "dev1", "password": "pwd"})
                data = client.get("/thermostatmodel").get_json()
            assert data["pause_setpoint"] == 135
            assert data["pause_dhw"] is True
            # Not a schedule program: the classic UI lists every key of this dict.
            assert "pause_setpoint" not in data["predefined_temperatures"]
        finally:
            with app.app_context():
                db.drop_all()
