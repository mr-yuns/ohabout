import test from 'node:test';
import assert from 'node:assert/strict';
import { changeSpaceField, receiveSpaceEdits, resolveSpaceField, savedSpaceEdits, saveSpaceSettings, spaceEdit, splitSpaceEdits } from '../src/lib/spaceSave.js';
import { defaultStageList } from '../src/lib/stages.js';

const space = { name: '기획팀', description: '원래 설명', defaultStages: defaultStageList(), canManage: true, canStages: true };

test('두 관리자가 다른 필드를 수정하면 내 초안의 기준값과 변경분만 보내고 새 설명은 화면에 반영한다', () => {
  const edits = changeSpaceField({}, space, 'name', '기획팀 QA');
  const remote = {...space, description:'동료가 쓴 설명'};
  const {values, patch, conflicts} = spaceEdit(remote, edits);
  assert.equal(values.description, remote.description);
  assert.equal(values.name, '기획팀 QA');
  assert.deepEqual(patch, {name:'기획팀 QA', expected:{name:'기획팀'}});
  assert.deepEqual(conflicts, []);
});

test('같은 필드가 바뀌면 내 초안과 최신값을 비교해 선택하고, 한 번 더 바뀌면 다시 확인한다', () => {
  const mine = changeSpaceField({}, space, 'name','내 이름');
  const remote = {...space,name:'동료 이름'};
  assert.deepEqual(spaceEdit(remote,mine).conflicts, ['name']);
  assert.equal(spaceEdit(remote,mine).values.name,'내 이름');
  const rebased = resolveSpaceField(mine,remote,'name',true);
  assert.deepEqual(spaceEdit(remote,rebased).patch, {name:'내 이름',expected:{name:'동료 이름'}});
  assert.deepEqual(spaceEdit({...remote,name:'다른 이름'},rebased).conflicts, ['name']);
  assert.equal(spaceEdit(remote,resolveSpaceField(mine,remote,'name',false)).values.name,'동료 이름');
});

test('단계 순서·역할은 하나의 필드로 비교하고 권한을 잃은 정보는 저장에서 제외한다', () => {
  const cur = {...space, defaultStages:[{id:'s1',label:'기획',roles:[]},{id:'s2',label:'구현',roles:['개발']}]};
  const stages = [cur.defaultStages[1],cur.defaultStages[0]];
  const fields = changeSpaceField(changeSpaceField({},cur,'description','내 설명'),cur,'defaultStages',stages);
  assert.deepEqual(spaceEdit(cur,fields).patch, {
    description:'내 설명',defaultStages:stages,expected:{description:'원래 설명',defaultStages:cur.defaultStages},
  });
  assert.deepEqual(spaceEdit({...cur,canManage:false},fields).patch, {defaultStages:stages,expected:{defaultStages:cur.defaultStages}});
  assert.deepEqual(spaceEdit({...cur,defaultStages:cur.defaultStages.map(s=>({...s,roles:['새 역할']}))},fields).conflicts, ['defaultStages']);
  const restored = defaultStageList().map((s,i)=>({...s,id:'generated'+i}));
  assert.equal(spaceEdit(cur,changeSpaceField({},cur,'defaultStages',restored)).patch.defaultStages,null);
});

test('먼저 같은 내용으로 저장된 초안과 실질적인 변경이 없는 초안은 다음 원격 변경을 따른다', () => {
  const remote = {...space,name:'바뀐 이름'};
  for (const value of ['바뀐 이름',space.name+' ']) {
    const edit = changeSpaceField({}, space, 'name',value);
    const next = receiveSpaceEdits(edit,remote);
    assert.deepEqual(next,{});
    assert.equal(spaceEdit({...remote,name:'다시 변경'},next).values.name,'다시 변경');
    assert.deepEqual(changeSpaceField(edit,remote,'name','이어서 편집').name.base,'바뀐 이름');
  }
});

test('떠날 때는 보낼 수 있는 칸만 추리고, 보낼 수 없는 칸의 까닭을 말한다', () => {
  const edit = (values) => Object.entries(values).reduce((all, [field, value]) => changeSpaceField(all, space, field, value), {});
  const send = (remote, edits) => { const { send: s, held } = splitSpaceEdits(remote, edits); return [Object.keys(s), held]; };
  assert.deepEqual(send(space, edit({ name: ' ', description: '새 설명' })), [['description'], '워크스페이스 이름을 입력해 주세요.']);
  assert.deepEqual(send({ ...space, name: '동료 이름' }, edit({ name: '내 이름', description: '새 설명' })), [['description'], '다른 관리자가 워크스페이스 이름 항목을 수정했어요.']);
  assert.deepEqual(send({ ...space, name: '동료 이름', description: '동료 설명' }, edit({ name: '내 이름', description: '새 설명' })), [[], '다른 관리자가 워크스페이스 이름, 설명 항목을 수정했어요.']);
  const twice = defaultStageList().map((s, i) => (i ? { ...s, label: defaultStageList()[0].label } : s));
  assert.deepEqual(send(space, edit({ name: '새 이름', defaultStages: twice })), [['name'], '같은 이름의 진행 단계가 있어요.']);
  assert.deepEqual(send(space, edit({ name: '새 이름', description: '새 설명' })), [['name', 'description'], '']);
  assert.deepEqual(send({ ...space, canManage: false }, edit({ name: '새 이름' })), [[], '']);
});

test('저장이 끝난 칸은 빼고, 저장하는 사이 더 고친 칸은 저장된 값에서 이어 고친 것으로 남긴다', () => {
  const sent = changeSpaceField({}, space, 'description', '첫 글');
  const now = { ...space, description: '첫 글' };
  assert.deepEqual(savedSpaceEdits(sent, sent, now), {});
  const typed = savedSpaceEdits(changeSpaceField(sent, space, 'description', '둘째 글'), sent, now);
  assert.deepEqual(spaceEdit(now, typed).conflicts, []);
  assert.deepEqual(spaceEdit(now, typed).patch, { description: '둘째 글', expected: { description: '첫 글' } });
  const other = savedSpaceEdits(changeSpaceField(sent, space, 'name', '새 이름'), sent, now);
  assert.deepEqual(spaceEdit(now, other).patch, { name: '새 이름', expected: { name: '기획팀' } }, '보내지 않은 칸은 그대로');
});

test('단계의 ID 만 바뀌었으면 겹친 것이 아니라, 지금 목록을 기준으로 보낸다', () => {
  const at = (ids) => ({ ...space, defaultStages: ids.map((id, i) => ({ id, label: ['기획', '구현'][i], roles: [] })) });
  const edits = changeSpaceField({}, at(['a', 'b']), 'defaultStages', [{ id: 'b', label: '구현', roles: [] }, { id: 'a', label: '기획', roles: [] }]);
  const { patch, conflicts } = spaceEdit(at(['c', 'd']), edits);
  assert.deepEqual([conflicts, patch.expected], [[], { defaultStages: at(['c', 'd']).defaultStages }]);
});

test('서버가 지원할 때는 기준값을 포함한 PATCH 한 건, 옛 서버는 필요한 항목만 나눠 저장한다', async () => {
  const original = {...space, id:8};
  const stages = [{label:'합의',roles:[]},{label:'검토',roles:[]}];
  const patch = {name:'합의팀',defaultStages:stages,expected:{name:original.name,defaultStages:original.defaultStages}};
  let latest = {...original,description:'동료 설명'};
  const calls=[];
  const request = async (method, path, body) => {
    calls.push([method,body]);
    if (method === 'PATCH') latest = {...latest,...body};
    return {space:latest};
  };
  await saveSpaceSettings({...original,supportsSettingsPatch:true},patch,request);
  assert.deepEqual(calls,[['PATCH',patch]]);
  calls.length=0;
  latest={...original,description:'동료 설명'};
  await saveSpaceSettings(original,patch,request);
  assert.deepEqual(calls,[['GET',undefined],['PATCH',{name:'합의팀'}],['GET',undefined],['PATCH',{defaultStages:stages}]]);
  assert.equal(latest.description,'동료 설명');
});

test('옛 서버는 남은 쓰기 전에 권한·기준을 다시 확인하고 저장된 이름은 재전송하지 않는다', async () => {
  const original={...space,id:8}, stages=[{label:'정리'},{label:'동의'}];
  const patch={name:'팀 이름',defaultStages:stages,expected:{name:space.name,defaultStages:space.defaultStages}};
  for (const cause of ['conflict','role','error','lost']) {
    let latest=original, read=0, writes=[];
    const req=async(method,path,body)=>{
      if(method==='GET'){
        if(++read===2 && cause==='role') latest={...latest,canManage:false,canStages:false};
        if(read===2 && cause==='conflict') latest={...latest, defaultStages:[{label:'타인'},{label:'수정'}]};
      } else {
        writes.push(body);
        if (cause==='error'&&body.defaultStages) throw Error('일시 저장 실패');
        latest={...latest,...body};
        if(cause==='lost') throw Error('저장 후 응답 유실');
      }
      return {space:latest};
    };
    if(cause==='lost'){
      await saveSpaceSettings(original,patch,req);
      assert.equal(writes.length,2);
      assert.deepEqual(latest.defaultStages,stages);
    }else{
      await assert.rejects(saveSpaceSettings(original,patch,req), e=>{
        assert.deepEqual(e.detail.saved,['name']);
        assert.match(e.message,/이름/);
        if(cause==='conflict') assert.equal(e.code,'space_settings_changed');
        if(cause==='role') assert.equal(e.code,'not_space_admin');
        return true;
      });
      assert.equal(writes.length,cause==='error'?2:1);
      if(cause==='error'){
        const recovered=[];
        await saveSpaceSettings(original,patch,async(method,path,body)=>{
          if(method==='PATCH'){recovered.push(body);latest={...latest,...body};} return {space:latest};
        });
        assert.deepEqual(recovered,[{defaultStages:stages}]);
      }
    }
  }
});

test('적용한 요청의 응답과 확인 조회를 놓쳐도 다음 저장에서 실제 값을 확인한다', async () => {
  const original={...space,id:8}, stages=[{label:'정리'},{label:'동의'}];
  const patch={description:'확인할 설명',defaultStages:stages,expected:{description:space.description,defaultStages:space.defaultStages}};
  let latest=original, offline=false;
  const writes=[];
  const request=async(method,path,body)=>{
    if (offline) throw Error('연결 끊김');
    if(method==='PATCH'){
      writes.push(body);latest={...latest,...body};
      if(body.description) {offline=true;throw Error('응답 유실');}
    }
    return {space:latest};
  };
  await assert.rejects(saveSpaceSettings(original,patch,request), {code:'space_save_unverified'});
  offline=false;
  await saveSpaceSettings(original,patch,request);
  assert.deepEqual(writes,[{description:'확인할 설명'},{defaultStages:stages}]);
});
