"""threads-cli: A read-only terminal-first CLI and Python library for Meta Threads."""

from __future__ import annotations

import importlib
from typing import TYPE_CHECKING, Any

try:
    from importlib.metadata import version

    __version__ = version("threads-cli")
except Exception:
    __version__ = "0.1.0"

if TYPE_CHECKING:
    from .archive import ArchiveStore
    from .auth import (
        clear_session_file,
        load_session,
        parse_session_payload,
        save_session_file,
        summarize_session_sanitized,
    )
    from .client import ThreadsClient
    from .config import (
        get_archive_db_path,
        get_config_dir,
        get_data_dir,
        get_session_path,
        load_config,
    )
    from .exceptions import (
        AuthenticationError,
        ChallengeRequiredError,
        DependencyError,
        InvalidInputError,
        NetworkError,
        NotFoundError,
        RateLimitError,
        SchemaChangedError,
        ThreadsError,
    )
    from .export_importer import ExportImportReport, decode_meta_mojibake, import_meta_export
    from .models import (
        Author,
        Comment,
        Media,
        Metrics,
        PageResult,
        Post,
        PostDetail,
        SessionKeyStatus,
        SessionSummary,
        ThreadGroup,
    )
    from .semantic import (
        DEFAULT_CATEGORIES,
        CategoryPrototype,
        EmbeddingClient,
        RerankClient,
        build_ai_tag_pack,
        classify_posts_by_embedding,
        cosine_similarity,
        pack_vector_f32,
        semantic_search_posts,
        unpack_vector_f32,
    )
    from .serialization import (
        groups_to_compact_data,
        groups_to_data,
        groups_to_markdown,
        post_detail_to_dict,
        post_to_compact_dict,
        post_to_dict,
        session_summary_to_dict,
    )

_LAZY_EXPORTS: dict[str, tuple[str, str]] = {
    "ArchiveStore": (".archive", "ArchiveStore"),
    "ThreadsClient": (".client", "ThreadsClient"),
    "load_config": (".config", "load_config"),
    "get_config_dir": (".config", "get_config_dir"),
    "get_data_dir": (".config", "get_data_dir"),
    "get_archive_db_path": (".config", "get_archive_db_path"),
    "get_session_path": (".config", "get_session_path"),
    "load_session": (".auth", "load_session"),
    "parse_session_payload": (".auth", "parse_session_payload"),
    "save_session_file": (".auth", "save_session_file"),
    "clear_session_file": (".auth", "clear_session_file"),
    "summarize_session_sanitized": (".auth", "summarize_session_sanitized"),
    "Author": (".models", "Author"),
    "Media": (".models", "Media"),
    "Metrics": (".models", "Metrics"),
    "Post": (".models", "Post"),
    "Comment": (".models", "Comment"),
    "PostDetail": (".models", "PostDetail"),
    "ThreadGroup": (".models", "ThreadGroup"),
    "PageResult": (".models", "PageResult"),
    "SessionKeyStatus": (".models", "SessionKeyStatus"),
    "SessionSummary": (".models", "SessionSummary"),
    "ExportImportReport": (".export_importer", "ExportImportReport"),
    "decode_meta_mojibake": (".export_importer", "decode_meta_mojibake"),
    "import_meta_export": (".export_importer", "import_meta_export"),
    "ThreadsError": (".exceptions", "ThreadsError"),
    "AuthenticationError": (".exceptions", "AuthenticationError"),
    "ChallengeRequiredError": (".exceptions", "ChallengeRequiredError"),
    "RateLimitError": (".exceptions", "RateLimitError"),
    "NotFoundError": (".exceptions", "NotFoundError"),
    "NetworkError": (".exceptions", "NetworkError"),
    "SchemaChangedError": (".exceptions", "SchemaChangedError"),
    "InvalidInputError": (".exceptions", "InvalidInputError"),
    "DependencyError": (".exceptions", "DependencyError"),
    "post_to_dict": (".serialization", "post_to_dict"),
    "post_to_compact_dict": (".serialization", "post_to_compact_dict"),
    "groups_to_data": (".serialization", "groups_to_data"),
    "groups_to_compact_data": (".serialization", "groups_to_compact_data"),
    "groups_to_markdown": (".serialization", "groups_to_markdown"),
    "post_detail_to_dict": (".serialization", "post_detail_to_dict"),
    "session_summary_to_dict": (".serialization", "session_summary_to_dict"),
    "DEFAULT_CATEGORIES": (".semantic", "DEFAULT_CATEGORIES"),
    "CategoryPrototype": (".semantic", "CategoryPrototype"),
    "EmbeddingClient": (".semantic", "EmbeddingClient"),
    "RerankClient": (".semantic", "RerankClient"),
    "build_ai_tag_pack": (".semantic", "build_ai_tag_pack"),
    "classify_posts_by_embedding": (".semantic", "classify_posts_by_embedding"),
    "cosine_similarity": (".semantic", "cosine_similarity"),
    "pack_vector_f32": (".semantic", "pack_vector_f32"),
    "semantic_search_posts": (".semantic", "semantic_search_posts"),
    "unpack_vector_f32": (".semantic", "unpack_vector_f32"),
}

__all__ = [
    "__version__",
    "ArchiveStore",
    "ThreadsClient",
    "load_config",
    "get_config_dir",
    "get_data_dir",
    "get_archive_db_path",
    "get_session_path",
    "load_session",
    "parse_session_payload",
    "save_session_file",
    "clear_session_file",
    "summarize_session_sanitized",
    "Author",
    "Media",
    "Metrics",
    "Post",
    "Comment",
    "PostDetail",
    "ThreadGroup",
    "PageResult",
    "SessionKeyStatus",
    "SessionSummary",
    "ExportImportReport",
    "decode_meta_mojibake",
    "import_meta_export",
    "ThreadsError",
    "AuthenticationError",
    "ChallengeRequiredError",
    "RateLimitError",
    "NotFoundError",
    "NetworkError",
    "SchemaChangedError",
    "InvalidInputError",
    "DependencyError",
    "post_to_dict",
    "post_to_compact_dict",
    "groups_to_data",
    "groups_to_compact_data",
    "groups_to_markdown",
    "post_detail_to_dict",
    "session_summary_to_dict",
    "DEFAULT_CATEGORIES",
    "CategoryPrototype",
    "EmbeddingClient",
    "RerankClient",
    "build_ai_tag_pack",
    "classify_posts_by_embedding",
    "cosine_similarity",
    "pack_vector_f32",
    "semantic_search_posts",
    "unpack_vector_f32",
]


def __getattr__(name: str) -> Any:
    spec = _LAZY_EXPORTS.get(name)
    if spec is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module_name, attr_name = spec
    module = importlib.import_module(module_name, __name__)
    value = getattr(module, attr_name)
    globals()[name] = value
    return value


def __dir__() -> list[str]:
    return sorted(set(globals()) | set(__all__))
