"""Exercise the camera's table rules at three analysed frames per second."""

from vision.state import StateConfig, TableStateMachine


def camera_table():
    config = StateConfig.from_dict({
        "window_seconds": 3,
        "hold_seconds": {
            "OCCUPIED": 5, "EATING": 3, "NEEDS_CLEARING": 8, "READY": 5, "FREE": 2,
        },
        "assume_dirty_after_guests": False,
        "min_dirty_seconds": 15,
    })
    return TableStateMachine("T03", config)


def observe(table, start, seconds, people, dish_every=None):
    """Return the transitions, ignoring headcount-only updates."""
    changes = []
    for frame in range(start * 3, (start + seconds) * 3):
        dish = dish_every is not None and frame % dish_every == 0
        before = table.state
        event = table.update(frame / 3, people, dish)
        if table.state != before:
            assert event["state"] == table.state
            changes.append(table.state)
    return changes


def test_empty_table_with_persistent_object_does_not_request_cleaning():
    table = camera_table()
    assert observe(table, 0, 30, 0, dish_every=1) == []
    assert table.state == "FREE"


def test_meal_with_intermittent_detections_is_confirmed_after_seating():
    table = camera_table()
    assert observe(table, 0, 10, 4) == ["OCCUPIED"]
    # Only one in four frames sees a dish. People remain visible throughout.
    assert observe(table, 10, 12, 4, dish_every=4) == ["EATING"]
    assert table.dishes
    assert observe(table, 22, 10, 4) == []
    assert table.state == "EATING"
    assert not table.dishes
    assert observe(table, 32, 10, 0) == ["FREE"]


def test_single_dish_hit_at_start_does_not_confirm_a_meal():
    table = camera_table()
    table.update(0, 4, True)
    assert observe(table, 1, 20, 4) == ["OCCUPIED"]
    assert table.state == "OCCUPIED"


def test_cancelled_seating_cannot_supply_dishes_to_later_guests():
    table = camera_table()
    assert observe(table, 0, 2, 1, dish_every=1) == []
    assert observe(table, 2, 8, 0) == []
    assert observe(table, 10, 20, 4) == ["OCCUPIED"]


def test_meal_evidence_does_not_relax_the_cleaning_threshold():
    table = camera_table()
    assert observe(table, 0, 12, 2, dish_every=1) == ["OCCUPIED", "EATING"]
    assert observe(table, 12, 15, 0, dish_every=4) == ["FREE"]


def test_real_departure_can_still_require_cleaning_and_finish_once():
    table = camera_table()
    assert observe(table, 0, 12, 2, dish_every=1) == ["OCCUPIED", "EATING"]
    assert observe(table, 12, 15, 0, dish_every=1) == ["NEEDS_CLEARING"]
    assert observe(table, 27, 25, 0) == ["READY"]
    assert observe(table, 52, 15, 0, dish_every=1) == []
    assert table.state == "READY"


def test_isolated_hits_do_not_turn_seated_guests_into_a_meal():
    table = camera_table()
    assert observe(table, 0, 20, 4, dish_every=6) == ["OCCUPIED"]


def test_dishes_seen_only_in_frames_without_people_do_not_count_as_a_meal():
    table = camera_table()
    assert observe(table, 0, 10, 4) == ["OCCUPIED"]
    for frame in range(30, 90):
        dish = frame % 3 == 0
        table.update(frame / 3, 0 if dish else 4, dish)
        assert table.state == "OCCUPIED"
