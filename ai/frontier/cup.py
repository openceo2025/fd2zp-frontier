"""指名済みの追加学習2系統から確認戦まで。無指定は進捗表示だけ。
ai/ で python -m frontier.cup --run。中断後も同じコマンドで続行する。
"""
import argparse
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT=Path(__file__).resolve().parents[1]
STORE=ROOT/'data'/'arena'
MODELS=('lab/school-a/s050','lab/school-b/s052')
NEXT=('lab/academy-a/s036','lab/academy-b/s036')

ALL = MODELS + NEXT
SCHOOL = ('0-0','1-1','0-1')
ACADEMY = ('2-2','3-3','2-3')
BRIDGE = ('0-0','1-1','2-2','3-3','0-1','2-3')
TABLE = BRIDGE + ('0-2','0-3','1-2','1-3')
RUNS = {
    'shortlist': (NEXT,('0-0','1-1'),240,20,527681),
    'windows': (MODELS,('0-0','1-1'),120,16,284708),
    'even': (MODELS,('0-0','1-1'),120,16,361478),
    'bridge': (ALL,BRIDGE,200,32,1621073),
    'trial64': (ALL,TABLE,800,64,2715083),
    'trial3': (ALL,TABLE,400,3,3512099),
    'trial256': (ALL,TABLE,400,256,4510289),
}

# 案数、1ファイルの最大局数、中間保存の目安。組ごとの乱数と対局番号を固定。
SIZES={
    'shortlist':(16,5500,1200),
    'windows':(24,4400,1152),
    'even':(18,4400,1152),
    'bridge':(8,4800,1200),
    'trial64':(1,2400,1200),
    'trial3':(1,2400,1200),
    'trial256':(1,2400,600),
}


# 指名前の3試験では案の並びも事前のものに限る。空白・改行は問わない。
DIGESTS={
    'shortlist':'b927c52755846e6ea1467eb047864f26974d217f3ee935f8efa7968f483d06c6',
    'windows':'08660826dc5b4b3e6f7e0b964585dd9db07d7adcea7cc8e12e00e9b349a7888e',
    'even':'2a656b9c35f1835daa639e9463ffd093c87d6a32f4d7378e9a45e197e2b05d18',
}


def plan_name(tag):
    return 'frozen' if tag.startswith('trial') else tag


def validate_plan(tag,base=ROOT):
    path=base/'data'/'arena'/(plan_name(tag)+'.json')
    rules=json.loads(path.read_text(encoding='utf-8-sig'))
    if tag in DIGESTS:
        digest=hashlib.sha256(json.dumps(list(rules.items()),sort_keys=True).encode()).hexdigest()
        if digest!=DIGESTS[tag]:
            raise ValueError(f'{tag} 指名した案と違います')
    else:
        stage='bridge-plan' if tag=='bridge' else 'bridge-result'
        lock=json.loads((base/'reports'/'frontier-next'/(stage+'.json')).read_text(encoding='utf8'))
        expected=lock['rules']
        if tag!='bridge':
            key=lock['selected']['name']
            expected={key:expected[key]}
        if list(rules.items())!=list(expected.items()):
            raise ValueError(f'{tag} 指名した案と違います')
    if len(rules)!=SIZES[tag][0]:
        raise ValueError('案数が違います')


def setup(tag):
    players,groups,n,sims,seed=RUNS[tag]
    _,chunk,piece=SIZES[tag]
    path=plan_name(tag)
    args=['frontier.arena',tag,'--variants',f'data/arena/{path}.json','--nets',*players,
          '--groups',','.join(groups),'--n',str(n),'--sims',str(sims),
          '--seed',str(seed),'--chunk',str(chunk),'--paired-variants','--piece',str(piece)]
    if sims in (16,20):
        args.extend('--judge 12000 8 8 --pro 4000 7 3'.split())
    if tag.startswith('trial'):
        args.append('--full-reads')
    return args


def blocks(tag):
    _,groups,n,_,seed=RUNS[tag]
    count,chunk,_=SIZES[tag]
    parts=min(n//2,(count*3*n+chunk-1)//chunk)
    for g,group in enumerate(groups):
        for i in range(parts):
            size=2*((n//2)//parts+int(i<(n//2)%parts))
            name=f'{group}-000'+(f'-{i:02d}' if parts>1 else '')+'.npz'
            yield name,(size,seed+g*100003+i*10000*1009)


def progress(tag,base=STORE):
    folder=base/tag
    wanted=dict(blocks(tag))
    saved={p.name for p in folder.glob('*.npz')}
    if saved-wanted.keys():
        raise ValueError(f'{tag} 計画外のファイル {sorted(saved-wanted.keys())}')
    factor=3*SIZES[tag][0]
    return (len(saved),len(wanted),factor*sum(wanted[k][0] for k in saved),
            factor*sum(n for n,_ in wanted.values()))


def assignments(x,n,count):
    import numpy as np
    if len(x)!=n*3*count:
        raise ValueError('割付件数')
    ids=np.argsort(x[:,25])
    if not np.array_equal(x[ids,25],np.arange(1,len(x)+1)):
        raise ValueError('対局番号が一致しません')
    y=x[ids,:3].reshape(n,3,count,3)
    if not (np.all(y[:,:,:,0]==np.arange(count)) and
            np.all(y[:,:,:,1]==np.arange(3)[None,:,None]) and
            np.all(y[:,:,:,2]==(np.arange(n)%2)[:,None,None])):
        raise ValueError('案と開始と席が一致しません')


def audit(tag):
    from .bridge import validate_sources
    from .core import lib
    from .arena import read
    from .train import low_priority
    low_priority()
    validate_plan(tag)
    progress(tag)
    opts,env,data=validate_sources(tag,set())
    if len(opts)!=SIZES[tag][0]:
        raise ValueError('案数が違います')
    if any(v['libraries']!=[Path(lib._name).name] for v in env.values()):
        raise ValueError('実施したエンジンが違います')
    for name,(n,seed) in blocks(tag):
        cfg,x,lines=read(STORE/tag/name)
        if (cfg['n'],cfg['seed'])!=(n,seed) or len(lines)!=len(x):
            raise ValueError(f'{name} 割付と棋譜件数が一致しません')
        assignments(x,n,len(opts))
    print('verified',tag,len(opts),'rules',sum(map(len,data.values())),'games',
          sum(int((a[:,4]==9).sum()) for a in data.values()),'cuts')


def check_time():
    until=os.getenv('FRONTIER_UNTIL_UTC')
    if ((ROOT/'models'/'stop').exists() or
        (until and datetime.now().timestamp()>=datetime.fromisoformat(until).timestamp())):
        print('停止の合図または終了時刻',flush=True)
        raise SystemExit(75)


def invoke(tag,args,*,gpu=False):
    check_time()
    env=dict(os.environ)
    env['OPENBLAS_NUM_THREADS']='1'
    env.setdefault('FRONTIER_THREADS','6')
    env.pop('FRONTIER_WINDOW',None)
    env['FRONTIER_EVEN']='0' if tag=='shortlist' else '1'
    if not gpu:
        env['CUDA_VISIBLE_DEVICES']='-1'
    elif args[0]!='frontier.arena':
        raise ValueError('対局以外のGPU使用')
    run=[sys.executable,'-B','-u','-m']+(['frontier.coexist'] if gpu else [])+args
    print(datetime.now().isoformat(timespec='seconds'),tag,*run[4:],flush=True)
    result=subprocess.run(run,env=env,cwd=ROOT)
    if result.returncode:
        raise SystemExit(result.returncode)


def run(tag,threads):
    players=RUNS[tag][0]
    validate_plan(tag)
    for p in players:
        f=ROOT/'models'/(p+'.pt')
        if not f.is_file():
            raise FileNotFoundError(f)
    saved,total,_,_=progress(tag)
    if saved!=total:
        invoke(tag,setup(tag),gpu=True)
    # ファイル数は完了の根拠にしない。実際の設定・割付・モデルを再検査。
    invoke(tag,['frontier.cup','--audit',tag])
    if tag.startswith('trial'):
        invoke(tag,['frontier.trial',tag,'--report'])
        return
    invoke(tag,['frontier.access',tag,'--threads',str(threads)])
    if tag=='shortlist':
        invoke(tag,['frontier.shortlist','--actual','--report'])
    elif tag=='even':
        invoke(tag,['frontier.bridge','--report'])
    elif tag=='bridge':
        invoke(tag,['frontier.bridge','--result','--report'])


def main():
    p=argparse.ArgumentParser()
    actions=p.add_mutually_exclusive_group()
    actions.add_argument('--run',action='store_true')
    actions.add_argument('--audit',choices=RUNS)
    p.add_argument('--through',choices=RUNS,default='trial256')
    p.add_argument('--threads',type=int,default=3,choices=range(1,7))
    a=p.parse_args()
    if a.audit:
        os.environ['CUDA_VISIBLE_DEVICES']='-1'
        os.environ['FRONTIER_EVEN']='0' if a.audit=='shortlist' else '1'
        os.environ.pop('FRONTIER_WINDOW',None)
        audit(a.audit)
        return
    for tag in RUNS:
        saved,total,n,size=progress(tag)
        print(f'{tag}: {saved}/{total} files ({n}/{size} assigned, before verification)',flush=True)
        if a.run:
            run(tag,a.threads)
        if tag==a.through:
            break


if __name__=='__main__':main()
