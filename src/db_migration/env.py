import asyncio
import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

# Every feature's models must be imported so autogenerate sees all tables
import src.app.agent_catalog.models
import src.app.agent_catalog.registry  # imports every agent, and with it each agent's run table
import src.app.agent_catalog.runs.models
import src.app.audit.models
import src.app.auth.models
import src.app.data_sources.models
import src.app.entities.models
import src.app.esign.models
import src.app.finance_pod.approvals.models
import src.app.finance_pod.billing.models
import src.app.finance_pod.clients.models
import src.app.finance_pod.invoices.models
import src.app.finance_pod.mail
import src.app.finance_pod.onboarding.models
import src.app.finance_pod.orders.models
import src.app.finance_pod.payments.models
import src.app.finance_pod.reference.models
import src.app.finance_pod.requests.models
import src.app.finance_pod.settings.models
import src.app.finance_pod.sourcing.models
import src.app.governance.models
import src.app.jobs.models
import src.app.monitoring.models
import src.app.service_pod.core.cases.models
import src.app.service_pod.core.messaging.models
import src.app.service_pod.core.snapshots.models
import src.app.service_pod.core.tasks.models
import src.app.service_pod.flows.ap_followups.models
import src.app.service_pod.flows.reporting.models  # noqa: F401
from src.app.common.models import Base

# this is the Alembic Config object, which provides
# access to the values within the .ini file in use.
config = context.config

# Interpret the config file for Python logging.
# This line sets up loggers basically.
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# DB URL comes from the environment (same variable the app uses), never from alembic.ini
database_url = os.environ.get("DATABASE_URL")
if not database_url:
    raise RuntimeError("DATABASE_URL is not set")
config.set_main_option("sqlalchemy.url", database_url)

target_metadata = Base.metadata

# other values from the config, defined by the needs of env.py,
# can be acquired:
# my_important_option = config.get_main_option("my_important_option")
# ... etc.


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode.

    This configures the context with just a URL
    and not an Engine, though an Engine is acceptable
    here as well.  By skipping the Engine creation
    we don't even need a DBAPI to be available.

    Calls to context.execute() here emit the given string to the
    script output.

    """
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata)

    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    """In this scenario we need to create an Engine
    and associate a connection with the context.

    """

    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode."""

    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
