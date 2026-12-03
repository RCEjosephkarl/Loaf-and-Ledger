"""Add weekly pay period and optional budget descriptions.

Revision ID: 0003_weekly_and_budget_desc
Revises: 0002_fortnightly
"""

import sqlalchemy as sa
from alembic import op

revision = "0003_weekly_and_budget_desc"
down_revision = "0002_fortnightly"
branch_labels = None
depends_on = None


def upgrade():
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TYPE payperiod ADD VALUE IF NOT EXISTS 'WEEKLY'")
    with op.batch_alter_table("budgets") as batch:
        batch.add_column(sa.Column("description", sa.String(120), nullable=True))


def downgrade():
    bind = op.get_bind()
    if bind.execute(
        sa.text("SELECT COUNT(*) FROM salary_profiles WHERE pay_period = 'WEEKLY'")
    ).scalar_one():
        raise RuntimeError("Remove weekly profiles before downgrading")
    with op.batch_alter_table("budgets") as batch:
        batch.drop_column("description")
    if bind.dialect.name == "postgresql":
        op.execute("ALTER TYPE payperiod RENAME TO payperiod_old")
        op.execute("CREATE TYPE payperiod AS ENUM ('MONTHLY', 'FORTNIGHTLY', 'ANNUAL')")
        op.execute(
            "ALTER TABLE salary_profiles ALTER COLUMN pay_period "
            "TYPE payperiod USING pay_period::text::payperiod"
        )
        op.execute("DROP TYPE payperiod_old")
