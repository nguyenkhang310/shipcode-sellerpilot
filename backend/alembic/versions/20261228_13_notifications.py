"""Shop events found in the background, who has read them and which phones to tell."""
from alembic import op
import sqlalchemy as sa

revision = '20261228_13'
down_revision = '20261021_12'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('seller_notification',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('shop_slug', sa.String(120), nullable=False),
        sa.Column('kind', sa.String(20), nullable=False),
        sa.Column('payload_json', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('pushed_at', sa.DateTime(), nullable=True))
    op.create_index('ix_seller_notification_shop_slug', 'seller_notification', ['shop_slug'])
    op.create_index('ix_seller_notification_created_at', 'seller_notification', ['created_at'])
    op.create_table('seller_notification_reader',
        sa.Column('shop_slug', sa.String(120), primary_key=True),
        sa.Column('user_id', sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column('last_read_id', sa.Integer(), nullable=False))
    op.create_table('seller_shop_watch',
        sa.Column('shop_slug', sa.String(120), primary_key=True),
        sa.Column('state_json', sa.Text(), nullable=False),
        sa.Column('checked_at', sa.DateTime(), nullable=False))
    op.create_table('seller_push_device',
        sa.Column('token', sa.String(200), primary_key=True),
        sa.Column('session_hash', sa.String(64), sa.ForeignKey('seller_session.token_hash', ondelete='CASCADE'), nullable=False),
        sa.Column('language', sa.String(2), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False))
    op.create_index('ix_seller_push_device_session_hash', 'seller_push_device', ['session_hash'])


def downgrade():
    op.drop_table('seller_push_device')
    op.drop_table('seller_shop_watch')
    op.drop_table('seller_notification_reader')
    op.drop_table('seller_notification')
