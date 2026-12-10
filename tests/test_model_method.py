from datetime import datetime, timezone

from app.db.models import ModelVersion, Prediction
from app.ml.predict import model_info
from app.services.quotes import prediction_payload


def test_model_info_reports_registered_weights_without_artifact_access():
    weights = {'cost': {'xgboost': .5, 'random_forest': .2, 'lightgbm': .3},
               'days': {'xgboost': .2, 'random_forest': .5, 'lightgbm': .3}}
    model = ModelVersion(version=7, data_stage='synthetic', eval_data='synthetic',
                         n_real=0, n_synthetic=300, weights=weights)
    info = model_info(model)
    assert info['weights'] == weights
    assert info['n_real'] == 0 and info['n_synthetic'] == 300
    model.weights = None
    assert model_info(model)['weights'] == {}


def test_historical_prediction_uses_its_own_model_weights(db, client):
    old = ModelVersion(version=1, data_stage='synthetic', eval_data='synthetic',
                       n_real=0, n_synthetic=60, weights={'cost': {'xgboost': .8}, 'days': {'lightgbm': .7}}, is_active=False)
    active = ModelVersion(version=2, data_stage='synthetic', eval_data='synthetic',
                          n_real=0, n_synthetic=300, weights={'cost': {'xgboost': .2}}, is_active=True)
    db.add_all([old, active]); db.flush()
    row = Prediction(id=1, model_version=old, created_at=datetime.now(timezone.utc), cost_pred=100,
                     cost_low=80, cost_high=120, days_pred=10, days_low=8, days_high=12,
                     formula_cost=100, risk={}, features={})
    historical = prediction_payload(row, db)['model']
    assert historical['version'] == 1 and historical['weights'] == old.weights
    operational = client.get('/api/models/active').json()
    assert operational['version'] == 2 and operational['weights'] == active.weights
