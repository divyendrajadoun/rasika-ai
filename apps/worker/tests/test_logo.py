"""The brand's logo goes on the end card, never in a card mid-reel."""

from rasika_worker.pipeline import attach_logo


def test_logo_joins_the_planned_end_card_and_leaves_the_middle() -> None:
    plan = {
        "elements": [
            {"id": "a", "type": "imageCard", "imageId": "logo"},
            {"id": "b", "type": "imageCard", "imageId": "photo"},
        ],
        "endCard": {"brand": "Asha Stores", "line1": "New stock every week"},
    }
    out = attach_logo(plan, "logo", {"name": "Asha Stores"})
    assert [e["id"] for e in out["elements"]] == ["b"]
    assert out["endCard"] == {
        "brand": "Asha Stores",
        "line1": "New stock every week",
        "logoImageId": "logo",
    }
    assert "logoImageId" not in plan["endCard"]  # the input is left alone


def test_logo_makes_an_end_card_from_the_brand() -> None:
    out = attach_logo({"elements": []}, "logo", {"name": "Asha Stores", "handle": "@asha"})
    assert out["endCard"] == {
        "brand": "Asha Stores",
        "line1": "Follow for more",
        "handle": "@asha",
        "logoImageId": "logo",
    }


def test_no_brand_name_means_no_new_end_card() -> None:
    assert "endCard" not in attach_logo({"elements": []}, "logo", {})
