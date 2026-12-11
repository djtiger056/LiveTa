from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.api import vision
from backend.core import bot as bot_module
from backend.vision.config import VisionRecognitionConfig
from backend.vision.providers import modelscope_vision


def test_vision_settings_can_be_read_saved_and_tested_without_api_key(monkeypatch):
    def unexpected_client(**kwargs):
        raise AssertionError("The SDK must not initialize without credentials")

    monkeypatch.setattr(modelscope_vision, "AsyncOpenAI", unexpected_client)
    saved_config = VisionRecognitionConfig(modelscope={"model": "existing-model", "timeout": 87})

    def save(section, value):
        assert section == "vision"
        storage.vision_config = VisionRecognitionConfig.model_validate(value)

    storage = SimpleNamespace(vision_config=saved_config, update_config=save)
    monkeypatch.setattr(bot_module, "config", storage)
    bot = bot_module.Bot.__new__(bot_module.Bot)
    bot.vision_manager = None

    app = FastAPI()
    app.include_router(vision.router)
    app.dependency_overrides[vision.get_bot] = lambda: bot

    with TestClient(app) as client:
        initial = client.get("/api/vision/config")
        assert initial.status_code == 200
        assert initial.json()["data"]["modelscope"]["model"] == "existing-model"
        updated = client.post("/api/vision/config", json={"follow_up_timeout": 7.5, "modelscope": {"timeout": 90}})
        assert updated.status_code == 200
        assert storage.vision_config.follow_up_timeout == 7.5
        assert storage.vision_config.modelscope.model == "existing-model"
        assert storage.vision_config.modelscope.timeout == 90
        assert bot.vision_manager.provider.client is None
        assert client.post("/api/vision/test-connection").json()["success"] is False
