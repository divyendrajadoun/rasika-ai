from pathlib import Path
from unittest.mock import Mock, patch

import pytest

from rasika_worker.pipeline import Pipeline, PipelineError
from rasika_worker.protocol import JobMessage, JobType


def fixture(tmp_path: Path) -> tuple[Mock, JobMessage]:
    pipeline = Mock()
    pipeline.s.work_dir = tmp_path
    pipeline.repo.project.return_value = {"deleted_at": True, "user_id": "u"}
    pipeline.repo.assets.return_value = [
        {"id": "file", "storage_key": "u/u/p/p/clip", "kind": "source_video"}
    ]
    pipeline.repo.one.return_value = None
    pipeline.repo.all.return_value = []
    pipeline.storage.delete_prefix.return_value = 0
    job = JobMessage(
        job_id="id",
        project_id="p",
        user_id="u",
        type=JobType.CLEANUP,
        payload={"keep_outputs": False, "deleted_project": True},
    )
    return pipeline, job


def test_shared_file_survives_project_cleanup(tmp_path: Path) -> None:
    pipeline, job = fixture(tmp_path)
    pipeline.repo.one.return_value = {"shared": True}
    pipeline.repo.all.return_value = [{"storage_key": "u/u/p/p/clip"}]
    Pipeline.cleanup(pipeline, job, Mock())
    pipeline.storage.delete.assert_not_called()
    pipeline.storage.delete_prefix.assert_called_once_with("u/u/p/p/", exclude={"u/u/p/p/clip"})


def test_failed_delete_keeps_metadata(tmp_path: Path) -> None:
    pipeline, job = fixture(tmp_path)
    pipeline.storage.delete.side_effect = OSError()
    with patch("time.sleep"), pytest.raises(PipelineError):
        Pipeline.cleanup(pipeline, job, Mock())
    assert pipeline.storage.delete.call_count == 3
    pipeline.repo.exec.assert_not_called()
    pipeline.storage.delete_prefix.assert_not_called()


def test_active_project_is_protected(tmp_path: Path) -> None:
    pipeline, job = fixture(tmp_path)
    pipeline.repo.project.return_value = {"deleted_at": None, "user_id": "u"}
    with pytest.raises(PipelineError):
        Pipeline.cleanup(pipeline, job, Mock())
    pipeline.storage.delete.assert_not_called()
    pipeline.repo.exec.assert_not_called()


def test_upload_failure_keeps_last_export(tmp_path: Path) -> None:
    pipeline, job = fixture(tmp_path)
    pipeline.storage.upload.side_effect = OSError()
    with pytest.raises(OSError):
        Pipeline.upload_asset(pipeline, job, "output_720", tmp_path / "new.mp4", "new")
    pipeline.repo.replace_assets.assert_not_called()
    pipeline.storage.delete.assert_not_called()


def test_stale_attempt_cannot_publish(tmp_path: Path) -> None:
    from contextlib import nullcontext

    pipeline, job = fixture(tmp_path)
    pipeline.repo.conn.return_value.transaction.return_value = nullcontext()
    pipeline.repo.one.side_effect = [{"deleted_at": None}, {"id": "newer"}]
    with pytest.raises(PipelineError):
        Pipeline.upload_asset(pipeline, job, "output_720", tmp_path / "new.mp4", "new")
    pipeline.repo.replace_assets.assert_not_called()
    pipeline.repo.insert_asset.assert_not_called()
