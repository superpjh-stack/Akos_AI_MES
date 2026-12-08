from app.api.access import get_principal
from app.api.main import app
from app.db.models import User, ProjectMember, Project
from tests.test_api import new_quote, _add_test_prediction


def test_quote_summary_before_status_pagination_and_stale(client, db):
    quote=new_quote(client)
    assert client.post(f"/api/quotes/{quote['id']}/confirm",json={'confirmed_by':'검토자'}).status_code==200
    revision=client.post(f"/api/quotes/{quote['id']}/revise").json()
    _add_test_prediction(db,revision,requested_days=999)
    result=client.get('/api/quotes',params={'overview':True,'page':1,'page_size':1,'status':'draft'}).json()
    assert result['summary']==dict(total=2,draft=1,confirmed=1)
    assert result['total']==1 and result['items'][0]['id']==revision['id']
    assert result['items'][0]['prediction_stale'] is True
    filtered=client.get('/api/quotes',params={'overview':True,'page':1,'version':1}).json()
    assert filtered['summary']==dict(total=1,draft=0,confirmed=1)
    empty=client.get('/api/quotes',params={'overview':True,'page':1,'q':'NOT-FOUND'}).json()
    assert empty['summary']==dict(total=0,draft=0,confirmed=0)
    assert isinstance(client.get('/api/quotes').json(),list)
    assert 'summary' not in client.get('/api/quotes?page=1').json()


def test_quote_summary_project_scope_and_synthetic(client, db):
    quote=new_quote(client)
    other=new_quote(client)
    db.get(Project,other['project_id']).is_synthetic=True;db.flush()
    user=User(username='quote-reader',display_name='견적자',role='estimator',password_hash='unused')
    db.add(user);db.flush();db.add(ProjectMember(project_id=quote['project_id'],user_id=user.id));db.flush()
    app.dependency_overrides[get_principal]=lambda:user
    result=client.get('/api/quotes',params={'overview':True,'page':1,'include_synthetic':True}).json()
    assert result['summary']==dict(total=1,draft=1,confirmed=0)
    assert {row['project_id'] for row in result['items']}=={quote['project_id']}
    assert client.get('/api/quotes',params={'overview':True,'page':1,'project_id':other['project_id']}).status_code==403
