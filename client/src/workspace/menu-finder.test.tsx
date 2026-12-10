import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter,useLocation} from 'react-router-dom';
import {MenuFinder} from '../components/menu-finder';
beforeEach(()=>{
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','');};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');};
});
afterEach(()=>{cleanup();vi.restoreAllMocks();});
function Location(){return <output aria-label="현재 위치">{useLocation().pathname}</output>;}
it('opens by shortcut, respects roles and closes after navigation',()=>{
 render(<MemoryRouter><MenuFinder role="viewer"/><Location/></MemoryRouter>);
 fireEvent.keyDown(window,{key:'k',ctrlKey:true});
 const dialog=screen.getByRole('dialog');
 expect(within(dialog).queryByRole('link',{name:'사용자 관리'})).toBeNull();
 fireEvent.change(screen.getByLabelText('이동할 메뉴'),{target:{value:'납기'}});
 expect(within(dialog).queryByRole('link',{name:'원가납기예측관리'})).toBeNull();
 fireEvent.click(within(dialog).getByRole('link',{name:'납기리스크분석'}));
 expect(screen.getByLabelText('현재 위치').textContent).toBe('/procurement/risks');
 expect(screen.queryByRole('dialog')).toBeNull();
});
it('does not stack a search dialog over an editing dialog and handles an empty search',()=>{
 const existing=document.createElement('dialog');existing.setAttribute('open','');document.body.appendChild(existing);
 render(<MemoryRouter><MenuFinder role="admin"/></MemoryRouter>);
 fireEvent.keyDown(window,{key:'k',metaKey:true});
 expect(screen.queryByLabelText('이동할 메뉴')).toBeNull();
 existing.remove();
 fireEvent.click(screen.getByRole('button',{name:'메뉴 검색'}));
 fireEvent.change(screen.getByLabelText('이동할 메뉴'),{target:{value:'없는메뉴XYZ'}});
 expect(screen.getByText('일치하는 메뉴가 없습니다. 다른 이름으로 검색해보세요.')).toBeTruthy();
});
