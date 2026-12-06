"""The Erota Google Ads campaign must import cleanly and never start spend by itself.

Google Ads rejects ad text that is a single character over a limit, and a mistake in the
structure (a negative keyword that blocks a keyword, a click landing on a page that drops
its UTM parameters) costs money silently once the campaign is live. These checks run on the
CSVs a person edits, and on the combined file they import.
"""

import copy
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
CAMPAIGN = REPO / "marketing" / "google-ads" / "erota"
sys.path.insert(0, str(CAMPAIGN))

import build_import  # noqa: E402


@pytest.fixture()
def campaign():
    return copy.deepcopy(build_import.load())


def test_the_campaign_as_committed_has_no_problems(campaign):
    assert build_import.validate(campaign) == []


def test_the_import_file_matches_the_csvs_it_is_built_from(campaign):
    committed = (CAMPAIGN / build_import.IMPORT_FILE).read_text(encoding="utf-8")
    assert committed == build_import.combine(campaign)


def test_every_campaign_imports_paused(campaign):
    assert {row["Campaign Status"] for row in campaign["campaigns"]} == {"Paused"}
    campaign["campaigns"][0]["Campaign Status"] = "Enabled"
    assert any("must be imported Paused" in e for e in build_import.validate(campaign))


def test_a_headline_one_character_over_the_limit_is_reported(campaign):
    campaign["ads"][0]["Headline 1"] = "x" * 31
    assert any("headline is 31 characters, limit 30" in e for e in build_import.validate(campaign))


def test_a_description_one_character_over_the_limit_is_reported(campaign):
    campaign["ads"][0]["Description 1"] = "x" * 91
    assert any("description is 91 characters, limit 90" in e for e in build_import.validate(campaign))


def test_a_negative_keyword_that_blocks_a_keyword_is_reported(campaign):
    keyword = campaign["keywords"][0]
    campaign["negative_keywords"].append(
        {"Campaign": keyword["Campaign"], "Keyword": "role play", "Criterion Type": "Campaign Negative Phrase"}
    )
    assert any("negative 'role play' blocks keyword" in e for e in build_import.validate(campaign))


def test_a_negative_in_one_campaign_does_not_count_against_another(campaign):
    one = campaign["keywords"][0]["Campaign"]
    elsewhere = next(k for k in campaign["keywords"] if k["Campaign"] != one)
    campaign["negative_keywords"].append(
        {"Campaign": one, "Keyword": elsewhere["Keyword"], "Criterion Type": "Campaign Negative Exact"}
    )
    assert build_import.validate(campaign) == []


@pytest.mark.parametrize("url", ["https://www.erota.io/sign-up", "https://www.erota.io/start?template=cold_call"])
def test_an_ad_cannot_land_on_a_page_that_drops_its_utm_parameters(campaign, url):
    campaign["ads"][0]["Final URL"] = url
    assert any("does not capture UTM attribution" in e for e in build_import.validate(campaign))


def test_an_ad_group_without_utm_tagging_is_reported(campaign):
    campaign["ad_groups"][0]["Final URL suffix"] = "utm_source=google"
    assert any("final URL suffix is missing" in e for e in build_import.validate(campaign))


def test_the_same_keyword_in_two_ad_groups_is_reported(campaign):
    first = campaign["keywords"][0]
    another_group = next(
        k["Ad Group"] for k in campaign["keywords"]
        if k["Campaign"] == first["Campaign"] and k["Ad Group"] != first["Ad Group"]
    )
    campaign["keywords"].append({**first, "Ad Group": another_group})
    assert any("duplicate keyword" in e for e in build_import.validate(campaign))
