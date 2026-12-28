from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.api.v1.endpoints.seller_tools import get_shop, shop_error
from app.db.session import get_session
from app.integrations import management
from app.integrations.ute_mall import ShopDatabaseError, UTEMallRepository
from app.services import notifications
from app.services.auth import require_seller

router = APIRouter(prefix='/notifications', tags=['notifications'])


class ReadRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    up_to: int = Field(ge=1)


class DeviceToken(BaseModel):
    model_config = ConfigDict(extra='forbid')
    token: str = Field(max_length=200, pattern=r'^Expo(?:nent)?PushToken\[[\w-]+\]$')


class DeviceRequest(DeviceToken):
    language: Literal['vi', 'en', 'zh', 'hk'] = 'vi'


@router.get('')
def recent(limit: int = Query(30, ge=1, le=100), seller=Depends(require_seller), session: Session = Depends(get_session),
           shop: UTEMallRepository = Depends(get_shop)):
    try:
        counters = management.tasks(shop)
    except ShopDatabaseError as error:
        raise shop_error(error) from error
    try:
        found = notifications.listing(session, shop, seller['user']['id'], limit)
    except OperationalError as error:
        raise HTTPException(503, detail={'code': 'notifications_unavailable',
                                         'message': 'Thông báo chưa sẵn sàng. Chạy lại npm run demo để cập nhật dữ liệu.'}) from error
    return {'data': {**found, 'tasks': counters}}


@router.post('/read')
def read(payload: ReadRequest, seller=Depends(require_seller), session: Session = Depends(get_session),
         shop: UTEMallRepository = Depends(get_shop)):
    notifications.mark_read(session, shop, seller['user']['id'], payload.up_to)
    return {'data': notifications.listing(session, shop, seller['user']['id'])}


@router.post('/devices', status_code=201)
def add_device(payload: DeviceRequest, request: Request, _seller=Depends(require_seller), session: Session = Depends(get_session)):
    notifications.register_device(session, request.state.seller_session, payload.token, payload.language)
    return {'data': {'registered': True}}


@router.post('/devices/remove')
def remove_device(payload: DeviceToken, request: Request, _seller=Depends(require_seller), session: Session = Depends(get_session)):
    notifications.remove_device(session, request.state.seller_session, payload.token)
    return {'data': {'registered': False}}
