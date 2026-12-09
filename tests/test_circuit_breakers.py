"""Hard circuit-breaker tests: auth wall, challenge, CAPTCHA, rate limit, GraphQL guards."""

from __future__ import annotations

from pathlib import Path

import pytest

from threads_cli.exceptions import (
    AuthenticationError,
    ChallengeRequiredError,
    RateLimitError,
    SchemaChangedError,
)
from threads_cli.graphql import check_graphql_errors, parse_graphql_json
from threads_cli.ssr import check_auth_html_response, extract_logged_in_actor_id


def test_accepts_threads_non_facebook_logged_in_ssr(fixtures_dir: Path) -> None:
    html = (fixtures_dir / "saved_ssr_sample.html").read_text(encoding="utf-8")
    cu = check_auth_html_response(200, "https://www.threads.com/saved", html, expect_logged_in=True)
    assert extract_logged_in_actor_id(cu) == "9900112233"


@pytest.mark.parametrize(
    ("status", "url", "html", "expected_exc"),
    [
        (401, "https://www.threads.com/saved", "", AuthenticationError),
        (403, "https://www.threads.com/saved", "", AuthenticationError),
        (429, "https://www.threads.com/saved", "", RateLimitError),
        (200, "https://www.threads.com/login?next=/saved", "<html></html>", AuthenticationError),
        (200, "https://www.threads.com/accounts/login/", "<html></html>", AuthenticationError),
        (200, "https://www.threads.com/challenge/12345", "<html></html>", ChallengeRequiredError),
        (200, "https://www.threads.com/checkpoint/99", "<html></html>", ChallengeRequiredError),
        (
            200,
            "https://www.threads.com/saved",
            "<html><body>Please confirm you're human to continue</body></html>",
            ChallengeRequiredError,
        ),
        (
            200,
            "https://www.threads.com/saved",
            '<html><script>["CurrentUserInitialData",[],{"USER_ID":"0","ACCOUNT_ID":"0","NON_FACEBOOK_USER_ID":"0","IS_THREADS_USER":false}]</script></html>',
            AuthenticationError,
        ),
    ],
)
def test_html_circuit_breakers(
    status: int, url: str, html: str, expected_exc: type[Exception]
) -> None:
    with pytest.raises(expected_exc):
        check_auth_html_response(status, url, html, expect_logged_in=True)


@pytest.mark.parametrize("bad_raw", ["[]", "null", '"string"', "123", "not-json"])
def test_graphql_rejects_non_object_or_invalid_json(bad_raw: str) -> None:
    with pytest.raises(SchemaChangedError):
        parse_graphql_json(bad_raw)


def test_graphql_strips_for_loop_prefix_and_classifies_errors() -> None:
    parsed = parse_graphql_json('for (;;);{"data": {"ok": true}}')
    assert parsed == {"data": {"ok": True}}
    check_graphql_errors(parsed)

    with pytest.raises(RateLimitError):
        check_graphql_errors({"errors": [{"code": 1675004, "message": "Rate limit exceeded"}]})

    with pytest.raises(ChallengeRequiredError):
        check_graphql_errors({"errors": [{"code": 999, "message": "checkpoint_required"}]})

    with pytest.raises(AuthenticationError):
        check_graphql_errors({"errors": [{"code": 1357004, "message": "Not logged in"}]})
