"""<SL> (status LED) and <SVSET> (setpoint + hot water) in the /api reply.

Checked against the firmware images hw1 20141018, hw2 30020018, hw3 30030030,
hw4 30040030/30040043 and hw5 30050046:
- all of them match the tag name exactly as "SL" (0..3); none knows "SLS";
- hw2-hw5 treat <SVSET>n</SVSET> as "setpoint n, hot water ON" and accept
  <SVSET><VAL>n</VAL><DHW>0|1</DHW></SVSET> to choose the hot-water bit;
- hw1 only knows <SVSET>n</SVSET> and would ignore the nested form.
"""

import re
import time
from datetime import datetime
from urllib.parse import urlencode

import pytest
import pytz

from thermostart import create_app

AMS = pytz.timezone("Europe/Amsterdam")

WEEK = [
    {"start": [0, 6, 30], "temperature": "home"},
    {"start": [0, 22, 0], "temperature": "pause"},
    {"start": [3, 7, 15], "temperature": "comfort"},
    {"start": [6, 23, 0], "temperature": "not_home"},
]
DHW = {"home": 1, "comfort": "1", "pause": 0, "not_home": 0}


class TestReplyTags:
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
            device.standard_week = WEEK
            device.dhw_programs = DHW
            device.cal_synced = True
            device.ui_synced = True
            device.hw = 4
            device.target_temperature = 205
            device.outside_temperature = 80
            device.outside_temperature_timestamp = int(time.time())
            db.session.add_all([location, device])
            db.session.commit()
        self.client = self.app.test_client()

    def teardown_method(self):
        from thermostart import db

        with self.app.app_context():
            db.drop_all()

    def _set(self, **fields):
        from thermostart import db
        from thermostart.models import Device

        with self.app.app_context():
            device = db.session.get(Device, "dev1")
            for key, value in fields.items():
                setattr(device, key, value)
            db.session.commit()

    def _at(self, monkeypatch, *when):
        from thermostart.models import Device

        now = AMS.localize(datetime(*when))
        monkeypatch.setattr(Device, "get_now_tz_aware", lambda self: now)

    def _reply(self, **params):
        from thermostart.ts.utils import decrypt_request, encrypt_response

        params = {
            "pv": 200,
            "hw": 4,
            "fw": 30040144,
            "ts": int(time.time()),
            **params,
        }
        payload = encrypt_response(urlencode(params), "pwd").decode().upper()
        response = self.client.get("/api", query_string=f"x_dev1_{payload}")
        assert response.status_code == 200
        return decrypt_request(response.data.decode().upper(), "pwd")

    # ── status LED ──

    @pytest.mark.parametrize(
        "stored, sent", [(0, 0), (1, 1), (2, 2), (3, 3), (None, 2), (7, 2), (-1, 2)]
    )
    def test_status_led_tag(self, stored, sent):
        from thermostart.models import Device
        from thermostart.ts.routes import _status_led_tag

        device = Device(hardware_id="x", password="y")
        device.sl = stored
        assert _status_led_tag(device) == f"<SL>{sent}</SL>"

    def test_init_reply_sends_sl_not_sls(self, monkeypatch):
        self._at(monkeypatch, 2026, 12, 7, 12, 0)
        self._set(sl=0)
        reply = self._reply(init=1, src=3, csv=205)
        assert "<SL>0</SL>" in reply
        assert "SLS" not in reply

    def test_ui_settings_resync_sends_sl(self):
        self._set(sl=1, ui_synced=False, ui_source="status_led_toggle")
        reply = self._reply()
        assert "<SL>1</SL>" in reply
        assert "SLS" not in reply

    # ── setpoint + hot water ──

    @pytest.mark.parametrize(
        "when, dhw",
        [
            ((2026, 12, 7, 12, 0), 1),  # Monday 12:00, "home"
            ((2026, 12, 7, 22, 0), 0),  # Monday 22:00, "pause" starts this minute
            ((2026, 12, 10, 9, 0), 1),  # Thursday, "comfort" ("1" as a string)
            ((2026, 12, 13, 23, 30), 0),  # Sunday 23:30, "not_home"
            ((2026, 12, 7, 5, 0), 0),  # Monday before 06:30: Sunday's "not_home"
        ],
    )
    def test_setpoint_keeps_hot_water_of_active_program(self, monkeypatch, when, dhw):
        self._at(monkeypatch, *when)
        self._set(ui_synced=False, ui_source="api_temperature_setter", source=2)
        reply = self._reply()
        assert f"<SVSET><VAL>205</VAL><DHW>{dhw}</DHW></SVSET>" in reply
        assert "<SVSET>205</SVSET>" not in reply

    def test_exception_decides_hot_water(self, monkeypatch):
        self._at(monkeypatch, 2026, 12, 7, 12, 0)  # week says "home" (DHW on)
        self._set(
            exceptions=[
                {
                    "start": [2026, 11, 7, 0, 0],
                    "end": [2026, 11, 7, 24, 0],
                    "temperature": "not_home",
                }
            ],
            ui_synced=False,
            ui_source="direct_temperature_setter_up",
            source=1,
        )
        reply = self._reply()
        assert "<SVSET><VAL>205</VAL><DHW>0</DHW></SVSET>" in reply

    def test_init_reply_uses_new_svset(self, monkeypatch):
        self._at(monkeypatch, 2026, 12, 7, 12, 0)
        reply = self._reply(init=1, src=3, csv=205)
        assert "<SVSET><VAL>205</VAL><DHW>1</DHW></SVSET>" in reply
        # INIT before SVSET: the firmware shares one DHW variable between them.
        assert reply.index("<INIT>") < reply.index("<SVSET>")

    def test_hw1_keeps_old_svset(self, monkeypatch):
        self._at(monkeypatch, 2026, 12, 7, 12, 0)
        self._set(hw=1, ui_synced=False, ui_source="api_temperature_setter", source=2)
        reply = self._reply(hw=1, fw=20141018)
        assert "<SVSET>205</SVSET>" in reply
        assert "<VAL>" not in reply

    def test_svset_is_well_formed(self, monkeypatch):
        self._at(monkeypatch, 2026, 12, 7, 12, 0)
        self._set(ui_synced=False, ui_source="api_temperature_setter", source=2)
        reply = self._reply()
        svset = re.search(r"<SVSET>(.*?)</SVSET>", reply).group(1)
        assert re.fullmatch(r"<VAL>\d{2,3}</VAL><DHW>[01]</DHW>", svset)


class TestStdWeekLookup:
    def _device(self, week):
        from thermostart.models import Device

        device = Device(hardware_id="x", password="y")
        device.standard_week = week
        return device

    @pytest.mark.parametrize(
        "when, label",
        [
            ((2026, 12, 7, 6, 29), "not_home"),  # Mon, before the first block
            ((2026, 12, 7, 6, 30), "home"),  # start minute is included
            ((2026, 12, 9, 12, 0), "pause"),  # Wed: Monday 22:00 still active
            ((2026, 12, 10, 7, 15), "comfort"),
            ((2026, 12, 13, 23, 59), "not_home"),
        ],
    )
    def test_wraps_and_includes_start_minute(self, when, label):
        device = self._device(WEEK)
        assert (
            device.get_std_week_predefined_label(AMS.localize(datetime(*when))) == label
        )

    def test_unsorted_week(self):
        device = self._device(list(reversed(WEEK)))
        now = AMS.localize(datetime(2026, 12, 10, 8, 0))
        assert device.get_std_week_predefined_label(now) == "comfort"

    def test_empty_week(self):
        device = self._device([])
        now = AMS.localize(datetime(2026, 12, 10, 8, 0))
        assert device.get_std_week_predefined_label(now) == "pause"
