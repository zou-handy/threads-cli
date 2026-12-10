"""Click entrypoint for threads-cli (`threads` / `threads-cli`)."""

from __future__ import annotations

import sys
from collections.abc import Sequence
from typing import Any

import click

from . import __version__
from .commands.archive_cmd import (
    archive_group,
    find_command,
    import_export_command,
    sync_command,
)
from .commands.auth_cmd import auth_group
from .commands.meta import completion_command, doctor_command
from .commands.public import (
    post_command,
    profile_command,
    replies_command,
    reposts_command,
    search_command,
)
from .commands.saved import liked_command, saved_command
from .commands.semantic_cmd import tag_command
from .exceptions import ThreadsError
from .output import emit_error, ensure_utf8_streams


class _ThreadsGroup(click.Group):
    """Click group that maps ThreadsError subclasses to structured SCHEMA.md envelopes."""

    def main(
        self,
        args: Sequence[str] | None = None,
        prog_name: str | None = None,
        complete_var: str | None = None,
        standalone_mode: bool = True,
        **extra: Any,
    ) -> Any:
        ensure_utf8_streams()
        raw_args = list(args) if args is not None else sys.argv[1:]
        as_json = "--json" in raw_args
        as_yaml = "--yaml" in raw_args
        try:
            rv = super().main(
                args=args,
                prog_name=prog_name,
                complete_var=complete_var,
                standalone_mode=False,
                **extra,
            )
            if standalone_mode:
                sys.exit(0)
            return rv
        except ThreadsError as exc:
            if not emit_error(exc.error_code, str(exc), as_json=as_json, as_yaml=as_yaml):
                click.echo(f"[threads-cli][{exc.error_code}] {exc}", err=True)
            if standalone_mode:
                sys.exit(exc.exit_code)
            raise
        except click.ClickException as exc:
            if not emit_error(
                "invalid_input", exc.format_message(), as_json=as_json, as_yaml=as_yaml
            ):
                exc.show()
            if standalone_mode:
                sys.exit(exc.exit_code)
            raise
        except click.exceptions.Exit as exc:
            if standalone_mode:
                sys.exit(exc.exit_code)
            return exc.exit_code
        except click.Abort:
            if standalone_mode:
                sys.exit(130)
            raise


@click.group(cls=_ThreadsGroup, context_settings={"help_option_names": ["-h", "--help"]})
@click.version_option(__version__, prog_name="threads-cli")
def cli() -> None:
    """Read-only Meta Threads CLI for humans and AI agents.

    Public commands (`profile`, `replies`, `reposts`, `post`, `search`) run 100%
    zero-login by default. Opt-in local session reuse (`auth import/status/clear`,
    `saved`, `search --auth`) uses owner-only XDG storage (0600) and Chrome-aligned
    TLS fingerprinting.
    """


cli.add_command(profile_command)
cli.add_command(replies_command)
cli.add_command(reposts_command)
cli.add_command(search_command)
cli.add_command(post_command)
cli.add_command(saved_command)
cli.add_command(liked_command)
cli.add_command(sync_command)
cli.add_command(find_command)
cli.add_command(tag_command)
cli.add_command(import_export_command)
cli.add_command(archive_group)
cli.add_command(auth_group)
cli.add_command(doctor_command)
cli.add_command(completion_command)


if __name__ == "__main__":
    cli()
