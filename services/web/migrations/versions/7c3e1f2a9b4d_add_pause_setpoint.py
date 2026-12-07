"""Add the setpoint and hot-water flag the thermostat holds in Pause mode.

Revision ID: 7c3e1f2a9b4d
Revises: e1b0d6f4a9c2
Create Date: 2026-12-07 13:00:00.000000

"""

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision = "7c3e1f2a9b4d"
down_revision = "e1b0d6f4a9c2"
branch_labels = None
depends_on = None


def upgrade():
    # Existing devices get 5.0 C / hot water off: the firmware's own fallback,
    # so nothing changes on the thermostat until the user picks a value.
    with op.batch_alter_table("device", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column(
                "pause_setpoint", sa.Integer(), nullable=False, server_default="50"
            )
        )
        batch_op.add_column(
            sa.Column(
                "pause_dhw", sa.Boolean(), nullable=False, server_default=sa.false()
            )
        )


def downgrade():
    with op.batch_alter_table("device", schema=None) as batch_op:
        batch_op.drop_column("pause_dhw")
        batch_op.drop_column("pause_setpoint")
