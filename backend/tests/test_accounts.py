import os
import subprocess
import sys


def test_account_workflow(tmp_path):
    script = '''
from fastapi.testclient import TestClient
from app.main import app
with TestClient(app) as c:
    def login(username, password):
        r = c.post('/api/login', json=dict(username=username,password=password))
        assert r.status_code == 200, r.text
        return {'Authorization': 'Bearer ' + r.json()['token']}
    m = login('manager','manager123')
    w = login('waiter','waiter123')
    assert c.post('/api/invitations',headers=w).status_code == 403
    code = c.post('/api/invitations',headers=m).json()['invite_code']
    body = dict(username='new@example.com',password='example-pass-123',invite_code=code)
    assert c.post('/api/register',json=body).status_code == 201
    assert c.post('/api/register',json={**body,'username':'other@example.com'}).status_code == 400
    n = login('NEW@example.com','example-pass-123')
    assert c.get('/api/me',headers=n).json()['role'] == 'waiter'
    assert c.get('/api/analytics/hourly',headers=n).status_code == 403
    assert c.put('/api/profile',headers=n,json=dict(full_name='New Waiter',email='new@example.com',phone='')).status_code == 200
    assert c.get('/api/profile',headers=n).json()['full_name'] == 'New Waiter'
    assert c.get('/api/profile',headers=m).json()['full_name'] == ''
    assert c.post('/api/login',json=dict(username='new@example.com',password='wrong')).status_code == 401
    assert {'ACCOUNT_CREATED','LOGIN_SUCCESS','LOGIN_FAILED','PROFILE_UPDATED'} <= {a['action'] for a in c.get('/api/account/activity',headers=n).json()}
    n2 = login('new@example.com','example-pass-123')
    sessions = c.get('/api/account/sessions',headers=n).json()
    sid = next(s['id'] for s in sessions if not s['current'])
    assert c.delete('/api/account/sessions/'+sid,headers=m).status_code == 404
    assert c.delete('/api/account/sessions/'+sid,headers=n).status_code == 200
    assert c.get('/api/me',headers=n2).status_code == 401
    assert c.post('/api/events',json=dict(table_id='T01',state='OCCUPIED',people_count=1),headers={'X-API-Key':'test-ingest'}).status_code == 200
    assert c.post('/api/tables/T01/served',headers=n).status_code == 403
    assert c.post('/api/tables/T01/arrived',headers=n).status_code == 403
    assert c.post('/api/tables/T01/assign',headers=m,json={'waiter_username':'new@example.com'}).status_code == 200
    assert c.post('/api/tables/T01/arrived',headers=n).status_code == 200
    assert c.post('/api/tables/T01/served',headers=n).status_code == 200
    assert c.post('/api/account/password',headers=n,json=dict(current_password='wrong',new_password='new-password-123')).status_code == 400
    assert c.post('/api/account/password',headers=n,json=dict(current_password='example-pass-123',new_password='new-password-123')).status_code == 200
    assert c.get('/api/me',headers=n).status_code == 401
    n = login('new@example.com','new-password-123')
    assert c.post('/api/logout',headers=n).status_code == 200
    assert c.get('/api/me',headers=n).status_code == 401
    n = login('new@example.com','new-password-123')
    from starlette.websockets import WebSocketDisconnect
    with c.websocket_connect('/ws') as ws:
        ws.send_text(n['Authorization'].split()[1])
        assert ws.receive_json()['type'] == 'tables'
        assert ws.receive_json()['type'] == 'alerts'
        assert c.post('/api/account/sessions/revoke-all',headers=n).status_code == 200
        ws.send_text('ping')
        try:
            ws.receive_json()
            raise AssertionError('Revoked socket still connected')
        except WebSocketDisconnect as err:
            assert err.code == 4401
    assert c.get('/api/me',headers=n).status_code == 401
'''
    env = dict(os.environ, DATABASE_URL=f"sqlite:///{tmp_path / 'account.db'}",
               AUTH_ENABLED="true", SEED_USERS="true", JWT_SECRET="test-only-secret-with-32-characters",
               MANAGER_PASSWORD="manager123", WAITER_PASSWORD="waiter123", INGEST_API_KEY="test-ingest",
               ALERT_CHECK_SECONDS="3600")
    result = subprocess.run([sys.executable, "-c", script], cwd=os.path.dirname(os.path.dirname(__file__)),
                            env=env, capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr
