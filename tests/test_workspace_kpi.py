from tests.test_platform import fat, new_project
from tests.test_workspace_process import create, result_data

BASE = '/api/workspace/kpi/'


def call(client, method, path, status=200, **kwargs):
    response = client.request(method, BASE + path, **kwargs)
    assert response.status_code == status, response.text
    return response.json()


def definition(client, **changes):
    return call(
        client,
        'POST',
        'definitions',
        201,
        json=dict(
            key='hours',
            name='기록 공수',
            formula_key='actual_hours',
            unit='h',
            direction='lower',
            active=True,
        )
        | changes,
    )


def target(client, did, **changes):
    return call(
        client,
        'POST',
        'targets',
        201,
        json=dict(
            definition_id=did,
            owner='담당',
            target=2,
            valid_from='2026-01-01',
            valid_to=None,
            project_id=None,
            process_code=None,
        )
        | changes,
    )


def test_achievement_zero_and_direction():
    from app.services.workspace.kpi import achievement

    assert achievement(None, 80, 'higher') is None
    assert achievement(40, 80, 'higher') == 50
    assert achievement(4, 2, 'lower') == 50
    assert achievement(0, 2, 'lower') is None
    assert achievement(0, 0, 'higher') is None


def test_revisions_and_productivity(client):
    pid = new_project(client)
    create(client, 'results', result_data(pid))
    create(client, 'results', result_data(pid, quantity=5, unit='kg'))
    create(client, 'results', result_data(new_project(client, 'SYN', synthetic=True), hours=14))
    did = definition(client)['id']
    shared = target(client, did)
    scoped = target(client, did, project_id=pid, process_code='ASSEMBLY', target=0)
    body = dict(revision=1, target=3, owner='새 담당', valid_from='2026-12-02', valid_to=None)
    updated = call(client, 'PUT', f'targets/{scoped["id"]}', json=body)
    assert updated['revision'] == 2 and updated['id'] != scoped['id']
    call(client, 'PUT', f'targets/{scoped["id"]}', 409, json=body)
    call(
        client,
        'POST',
        'targets',
        409,
        json={
            k: shared[k]
            for k in [
                'definition_id',
                'owner',
                'target',
                'valid_from',
                'valid_to',
                'project_id',
                'process_code',
            ]
        },
    )
    params = dict(project_id=pid, process_code='ASSEMBLY', start='2026-12-01', end='2026-12-01', page_size=1)
    data = call(client, 'GET', 'productivity', params=params)
    assert data['rows']['total'] == 2 and len(data['evidence']) == 1
    assert data['synthetic_count'] == 0
    actual = {m['key']: m for m in data['metrics']}
    assert actual['actual_hours']['value'] == 0 and actual['lead_time_hours']['value'] == 1
    assert actual['uptime_rate']['value'] is None and actual['uptime_rate']['denominator'] is None
    assert [(m['unit'], m['value']) for m in data['metrics'] if m['key'] == 'production_quantity'] == [
        ('EA', 1),
        ('kg', 5),
    ]
    (comparison,) = data['comparisons']
    assert (
        comparison['target_id'] == scoped['id']
        and comparison['status'] == 'met'
        and comparison['achievement'] is None
    )
    whole = call(client, 'GET', 'productivity', params=params | dict(end='2026-12-02'))
    assert whole['comparisons'][0]['target_id'] is None
    assert call(client, 'GET', 'productivity')['synthetic_count'] == 0
    assert call(client, 'GET', 'productivity', params=dict(include_synthetic=True))['synthetic_count'] == 1


def test_quality_items_claims_and_denominators(client, db):
    from app.db.models import Project

    pid = new_project(client)
    project = db.get(Project, pid)
    project.customer_claims = 0
    db.flush()
    root = fat(client, pid).json()
    last = fat(
        client, pid, previous_id=root['id'], action='조치', tested_on='2026-01-11', result='PASS'
    ).json()
    fat(client, pid, item_code='B')
    data = call(client, 'GET', 'quality', params=dict(project_id=pid, item_code='FAT-01'))
    metrics = {m['key']: m for m in data['metrics']}
    assert metrics['first_pass_rate']['value'] == 0 and metrics['final_pass_rate']['value'] == 100
    assert (
        metrics['final_failure_rate']['denominator'] == 1 and metrics['shipping_pass_rate']['value'] is None
    )
    assert f'record_id={last["id"]}' in data['evidence'][0]['href']
    claims = call(client, 'GET', 'quality', params=dict(project_id=pid, evidence_kind='claims'))
    metric = next(m for m in claims['metrics'] if m['key'] == 'customer_claims')
    assert metric['value'] == 0 and metric['denominator'] == 1
    assert claims['evidence'][0]['href'] == f'/projects/{pid}'


def test_registered_formulas_scope_and_frozen_semantics(client, db):
    from app.api.access import get_principal
    from app.api.main import app
    from app.db.models import ProjectMember, User

    pid = new_project(client)
    other = new_project(client, 'OTHER')
    base = dict(
        key='rate', name='합격목표', unit='%', direction='higher', active=True, formula_key='final_pass_rate'
    )
    call(client, 'POST', 'definitions', 422, json=base | dict(formula_key='x * 2'))
    call(client, 'POST', 'definitions', 422, json=base | dict(unit='EA'))
    definition = call(client, 'POST', 'definitions', 201, json=base)
    did = definition['id']
    body = dict(definition_id=did, target=90, owner='품질', valid_from='2026-01-01')
    global_target = call(client, 'POST', 'targets', 201, json=body)
    call(client, 'POST', 'targets', 422, json=body | dict(process_code='CUT'))
    call(client, 'POST', 'targets', 422, json=body | dict(project_id=other, target=101))
    specific = call(
        client, 'POST', 'targets', 201, json=body | dict(project_id=pid, valid_from='2026-01-12', target=85)
    )
    call(client, 'PUT', f'definitions/{did}', 409, json=base | dict(version=1, direction='lower'))
    call(client, 'PUT', f'definitions/{did}', json=base | dict(version=1, name='개정 명칭'))
    call(client, 'PUT', f'definitions/{did}', 409, json=base | dict(version=1))
    fat(client, pid, result='PASS')
    fat(client, other)
    user = User(username='kpi-reader', display_name='담당', role='viewer', password_hash='unused')
    db.add(user)
    db.flush()
    db.add(ProjectMember(project_id=pid, user_id=user.id))
    db.flush()
    app.dependency_overrides[get_principal] = lambda: user
    for path in ('definitions', 'targets'):
        call(client, 'GET', path, 403)
    call(client, 'POST', 'targets', 403, json=body)
    aggregate = call(client, 'GET', 'quality', params=dict(start='2026-01-01', end='2026-01-31'))
    assert (
        aggregate['evidence_total'] == 1 and aggregate['comparisons'][0]['target_id'] == global_target['id']
    )
    call(client, 'GET', 'quality', 403, params=dict(project_id=other))
    call(client, 'GET', 'productivity', 403, params=dict(project_id=other))

    def during(start, end):
        return call(client, 'GET', 'quality', params=dict(start=start, end=end, project_id=pid))[
            'comparisons'
        ][0]

    assert during('2026-01-10', '2026-01-10')['achievement'] == 111.11
    assert during('2026-01-10', '2026-01-12')['target_id'] is None
    no_trials = during('2026-01-12', '2026-01-17')
    assert (
        no_trials['target_id'] == specific['id']
        and no_trials['actual'] is None
        and no_trials['status'] == 'unavailable'
    )


def test_unit_comparison_no_target_and_real_zero_claim_history(client, db):
    from app.db.models import Project

    pid = new_project(client)
    other = new_project(client, 'OTHER')
    db.get(Project, pid).customer_claims = 0
    db.get(Project, other).customer_claims = 4
    db.flush()
    create(client, 'results', result_data(pid, quantity=4, unit='EA'))
    create(client, 'results', result_data(pid, quantity=15, unit='kg'))
    each = definition(
        client,
        key='pieces',
        name='생산 개수',
        unit='EA',
        direction='higher',
        formula_key='production_quantity',
    )
    definition(
        client,
        key='litres',
        name='생산 부피',
        unit='L',
        direction='higher',
        formula_key='production_quantity',
    )
    target(client, each['id'], target=8)
    data = call(client, 'GET', 'productivity', params=dict(start='2026-12-01', end='2026-12-01'))
    results = {r['unit']: r for r in data['comparisons']}
    assert (
        results['EA']['actual'] == 4
        and results['EA']['achievement'] == 50
        and results['EA']['status'] == 'unmet'
    )
    assert results['L']['actual'] is None and results['L']['target'] is None
    assert data['target_trend'][0]['day'] == '2026-12-01'
    claims = call(client, 'GET', 'quality', params=dict(evidence_kind='claims', page_size=1, page=3))
    metric = next(m for m in claims['metrics'] if m['key'] == 'customer_claims')
    assert (metric['value'], metric['numerator'], metric['denominator']) == (2, 4, 2)
    assert claims['evidence_total'] == 2 and claims['evidence'] == []


def test_synthetic_target_revisions_are_excluded_and_rebuilt_without_real_targets(client, db):
    from app.synth.generate import load_synthetic

    pid = new_project(client, 'SYN-OLD', synthetic=True)
    did = definition(client)['id']
    shared = target(client, did)
    synthetic = target(client, did, project_id=pid)
    path = f'targets/{synthetic["id"]}'
    call(client, 'PUT', path, json=dict(revision=1, target=0, owner='가상', valid_from='2026-12-01'))
    assert call(client, 'GET', 'targets')['total'] == 1
    listed = call(client, 'GET', 'targets', params=dict(include_synthetic=True))
    assert listed['total'] == 3 and next(x for x in listed['items'] if x['id'] == synthetic['id'])['revised']
    assert load_synthetic(db, replace=True, count=1) == 1
    remaining = call(client, 'GET', 'targets', params=dict(include_synthetic=True))
    assert [r['id'] for r in remaining['items']] == [shared['id']]


def test_daily_threshold_combines_recorded_decimal_hours_across_quantity_units(client):
    pid = new_project(client)
    for unit, hours in [('EA', 0.1), ('kg', 0.2)]:
        create(client, 'results', result_data(pid, unit=unit, hours=hours))
    metric = definition(client)
    target(client, metric['id'], target=0.3)
    data = call(client, 'GET', 'productivity', params=dict(start='2026-12-01', end='2026-12-01'))
    assert data['comparisons'][0]['actual'] == 0.3 and data['comparisons'][0]['status'] == 'met'
    assert data['target_trend'][0]['achievement'] == 100


def test_current_seoul_day_provisional_and_synthetic_goal_provenance(client, monkeypatch):
    from datetime import datetime
    from app.services.workspace import metrics

    class Morning(datetime):
        @classmethod
        def now(cls, tz):
            return cls(2026, 12, 2, 9, tzinfo=tz)

    monkeypatch.setattr(metrics, 'datetime', Morning)
    pid = new_project(client, 'SYN-PARTIAL', synthetic=True)
    for day in (1, 2):
        create(
            client,
            'results',
            result_data(
                pid,
                hours=0.001,
                started_at=f'2026-12-0{day}T07:00:00+09:00',
                ended_at=f'2026-12-0{day}T08:00:00+09:00',
            ),
        )
    for direction in ('lower', 'higher'):
        d = definition(client, key=direction, direction=direction)
        target(client, d['id'], project_id=pid, target=0.002)

    def result(day):
        return call(
            client,
            'GET',
            'productivity',
            params=dict(project_id=pid, include_synthetic=True, start=day, end=day),
        )

    underway = result('2026-12-02')
    for c in underway['comparisons'] + underway['target_trend']:
        assert c['status'] == 'provisional' and c['target_is_synthetic'] and c['actual'] == 0.001
        assert c['achievement'] == (50 if c['direction'] == 'higher' else 200)
    closed = result('2026-12-01')
    assert {c['status'] for c in closed['comparisons'] + closed['target_trend']} == {'met', 'unmet'}
    empty = result('2026-11-30')
    assert empty['synthetic_count'] == 0 and all(c['target_is_synthetic'] for c in empty['comparisons'])


def test_latest_target_follows_only_its_revision_chain(client):
    d = definition(client)
    root = target(client, d['id'], valid_to='2026-03-31')
    target(client, d['id'], valid_from='2026-04-01')
    child = call(
        client,
        'PUT',
        f'targets/{root["id"]}',
        json=dict(revision=1, target=3, owner='B', valid_from='2026-02-01', valid_to='2026-03-31'),
    )
    leaf = call(
        client,
        'PUT',
        f'targets/{child["id"]}',
        json=dict(revision=2, target=4, owner='C', valid_from='2026-03-01', valid_to='2026-03-31'),
    )
    assert call(client, 'GET', f'targets/{root["id"]}/latest')['id'] == leaf['id']
