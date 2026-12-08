import hashlib
import io

import pytest
from sqlalchemy import select

from app import config
from app.api.access import get_principal
from app.api.main import app
from app.db.models import DocumentBlob, DocumentVersion, IngestionBatch, IngestionItem, User
from app.documents import storage
from tests.test_documents import project, upload, complete, approve


@pytest.fixture(autouse=True)
def local_storage(tmp_path,monkeypatch):
    monkeypatch.setattr(config,'DOCUMENT_DIR',tmp_path/'documents')
    monkeypatch.setattr(config,'DOCUMENT_STORAGE','local')


def manifest(content=b'cloud foundation',name='batch.txt'):
    return {'filename':name,'byte_size':len(content),'sha256':hashlib.sha256(content).hexdigest()}


def create(client,pid,files=None,key='test-batch-request-0001'):
    return client.post(f'/api/library/projects/{pid}/batches',json={'name':'수집 검증','category':'기타','request_key':key,'files':files or [manifest()]})


def test_batch_idempotency_resume_mismatch_and_approval(client,db):
    pid=project(client,'BATCH-TEST');a=create(client,pid)
    assert a.status_code==201,a.text
    b=a.json();item=b['items'][0]
    assert create(client,pid).json()['id']==b['id']
    assert create(client,pid,[manifest(b'other')]).status_code==409
    url=f"/api/library/batches/{b['id']}/items/{item['id']}/file"
    assert client.post(url,files={'file':('batch.txt',b'wrong')}).status_code==409
    assert client.get(f"/api/library/batches/{b['id']}").json()['summary']['received']==0
    sent=client.post(url,files={'file':('batch.txt',b'cloud foundation')})
    assert sent.status_code==200,sent.text
    vid=sent.json()['version_id']
    assert client.post(url,files={'file':('batch.txt',b'cloud foundation')}).json()['version_id']==vid
    assert len(list(db.scalars(select(DocumentVersion).where(DocumentVersion.project_id==pid))))==1
    assert db.scalar(select(DocumentBlob).where(DocumentBlob.version_id==vid)).backend=='local'
    complete(db,vid);s=client.get(f"/api/library/batches/{b['id']}").json()['summary']
    assert s['ready']==1 and s['searchable']==0
    approve(client,vid)
    assert client.get(f"/api/library/batches/{b['id']}").json()['summary']['searchable']==1
    other=create(client,pid,key='test-batch-request-0002').json();ii=other['items'][0]
    assert client.post(f"/api/library/batches/{other['id']}/items/{ii['id']}/file",files={'file':('batch.txt',b'cloud foundation')}).json()['duplicate']
    assert client.get(f'/api/library/projects/{pid}/batches?limit=1').json()['total']==2


def test_batch_scope_viewer_and_invalid_manifest(client,db):
    pid=project(client,'BATCH-SCOPE');b=create(client,pid).json()
    viewer=User(id=-2,username='viewer',display_name='viewer',role='viewer',active=True)
    app.dependency_overrides[get_principal]=lambda:viewer
    assert client.get(f"/api/library/batches/{b['id']}").status_code==404
    assert client.get(f'/api/library/projects/{pid}/batches').status_code in {403,404}
    app.dependency_overrides[get_principal]=lambda:User(id=-1,username='admin',display_name='admin',role='admin',active=True)
    bad=manifest(name='../secret.txt')
    assert create(client,pid,[bad]).status_code==422
    bad=manifest();bad['byte_size']=storage.MAX_BYTES+1
    assert create(client,pid,[bad]).status_code==422
    assert create(client,pid,[manifest()]*1001).status_code==422


def test_local_snapshot_hash_and_path_guard(client,db,monkeypatch,tmp_path):
    pid=project(client,'BLOB-TEST');v=upload(client,pid).json()['version'];row=db.get(DocumentVersion,v['id'])
    # Switching future writes to S3 must not reinterpret existing local originals.
    monkeypatch.setattr(config,'DOCUMENT_STORAGE','s3')
    with storage.verified(db,row) as snap:
        assert snap.read_bytes()==b'ACOS motor quantity 4'
        assert snap != config.DOCUMENT_DIR/row.storage_key
    assert not snap.exists()
    for key in ['../secret','/secret','a/../../secret','a\\secret']:
        with pytest.raises(ValueError):storage.local_path(key)
    outside=tmp_path/'outside';outside.mkdir();config.DOCUMENT_DIR.mkdir(exist_ok=True)
    (config.DOCUMENT_DIR/'link').symlink_to(outside,target_is_directory=True)
    with pytest.raises(ValueError):storage.local_path('link/private.txt')
    (config.DOCUMENT_DIR/row.storage_key).write_bytes(b'changed')
    assert client.get(f"/api/library/versions/{v['id']}/original").status_code==409


def test_s3_version_encryption_checksum_and_bounded_read(monkeypatch):
    import boto3
    from botocore.stub import Stubber, ANY
    from botocore.response import StreamingBody
    client=boto3.client('s3',region_name='ap-northeast-2',aws_access_key_id='test',aws_secret_access_key='test')
    monkeypatch.setattr(storage,'s3_client',lambda:client)
    monkeypatch.setattr(config,'DOCUMENT_STORAGE','s3');monkeypatch.setattr(config,'S3_BUCKET','private-test-bucket');monkeypatch.setattr(config,'S3_KMS_KEY_ID','test-kms')
    content=b'ACOS S3';digest=hashlib.sha256(content).hexdigest()
    with Stubber(client) as stub:
        stub.add_response('get_bucket_versioning',{'Status':'Enabled'},{'Bucket':'private-test-bucket'})
        stub.add_response('put_object',{'VersionId':'version-1'},{'Bucket':'private-test-bucket','Key':'1/2/id.txt','Body':ANY,
            'ContentLength':len(content),'ContentType':'application/octet-stream','ServerSideEncryption':'aws:kms',
            'SSEKMSKeyId':'test-kms','ChecksumSHA256':ANY,'IfNoneMatch':'*'})
        ref=storage.put('1/2/id.txt',content)
        assert ref.object_version=='version-1'
        stream=StreamingBody(io.BytesIO(content),len(content))
        stub.add_response('get_object',{'Body':stream},{'Bucket':ref.bucket,'Key':ref.key,'VersionId':'version-1'})
        path=storage.materialize(ref,digest,len(content))
        assert path.read_bytes()==content;path.unlink()
        stub.add_response('delete_object',{}, {'Bucket':ref.bucket,'Key':ref.key,'VersionId':'version-1'})
        storage.remove(ref)
        stub.add_response('get_bucket_versioning',{}, {'Bucket':'private-test-bucket'})
        with pytest.raises(ValueError,match='버전'):storage.put('1/2/another.txt',content)
        stub.assert_no_pending_responses()
