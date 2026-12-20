"""CPU だけで再現できる均衡、切り札、王の継承、再開処理の検査。"""
import sys
import json
from pathlib import Path
import unittest
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from frontier.core import State, lib, ptr, rules, NGL, NPL, MAXL, TO, KEEP, PASS
from frontier.endings import squares
from frontier.tactics import mates,check as prove_mate
from frontier.door import probe as door, label as door_label
from frontier.five import witness, verify as check_five
from frontier.arena import V13,portions,feature_version,FEATURES,VERSIONS
from frontier.balance import gates,point,clustered_moments,opening_sensitivity
from frontier.sizing import equivalent,needed
from frontier.branches import check,compare
from frontier.insight import probe, trailing, V
from frontier.measure import C
from frontier.play import Runner
from frontier.scorecard import calibration
from frontier.selection import AXES, dominates
from frontier.calibrate import evaluate, classify
from frontier.matrix import solve,detail
from frontier.depth import delta,before_fixed,normalized_settings
from frontier.pawns import enumerate_pawns,counts as pawn_counts
from frontier.komi import rescore
from frontier.force import scan as scan_proof,K as FORCE
from frontier.capture import scan as scan_capture,K as CAPTURE
from frontier.parry import distance as move_distance
from frontier import paths,timing_policy as timing,replicate,strike
from frontier import teacher_sets
from frontier import reader,continuations,after,trump
from frontier import design,double,pressure,narrow
from frontier.specialists import assess,local_skill
from frontier.sightline import evidence,accuracy
from frontier.searchplan import features as trial_features,kernel,left_out
from frontier.debut import enumerate_jobs,notation
from frontier.debut_report import candidates,played


class SeparateReader(unittest.TestCase):
    def test_legal_game_and_repeatability(self):
        ru=rules(**dict(V13,limit2=0,hold2=23,crown=13))
        for mode in range(3):
            info,steps=reader.match(ru,mode,[],2,3,6,10,631703)
            self.assertEqual((info,steps),reader.match(ru,mode,[],2,3,6,10,631703))
            row,line=reader.complete(ru,mode,2,3,631703)
            self.assertEqual(line,steps)
            reader.replay(ru,row,line)
            self.assertEqual(row[4:8],info[1:5])
            with self.assertRaises(ValueError):
                reader.replay(ru,row,[KEEP]+line)
            with self.assertRaises(ValueError):
                reader.rank(ru,mode,[],0)
            with self.assertRaises(ValueError):
                reader.rank(ru,mode,[KEEP],2)
            with self.assertRaises(ValueError):
                reader.rank(ru,mode,[],2,25)
        visit,stage=reader.rank(ru,0,[1292],0)
        self.assertEqual(visit,2)
        self.assertEqual({x[1] for x in stage},{KEEP,TO+1})
        self.assertTrue(all(x[0]==-1 for x in stage))

    def test_bounded_results_are_not_estimates(self):
        src=Path(__file__).resolve().parents[1]/"reports"/"frontier-next"/"five-pure-wave.json"
        data=json.loads(src.read_text(encoding="utf8"))
        ru=rules(**data["rule"])
        for item in data["cases"]:
            prefix=item["prefix"]
            first=item["tree"][0]
            self.assertEqual(continuations.verify(ru,1,prefix+[first,TO])["length"],5)
            self.assertEqual(after.forced(ru,1,prefix,[first,TO])["length"],5)
        with self.assertRaises(ValueError):
            continuations.verify(ru,1,prefix+[first,KEEP])
        with self.assertRaises(ValueError):
            after.forced(ru,1,prefix,[first])
        item=data["cases"][0]
        prefix=item["prefix"]
        table,nodes=trump.probe(ru,1,prefix)
        self.assertGreater(nodes,0)
        col=trump.F
        row=table[table[:,col["move"]]==item["tree"][0]][0]
        self.assertEqual(row[col["a5"]],1)
        self.assertEqual(row[col["a3"]],0)
        self.assertEqual(row[col["aLoss"]],0)
        for v in table:
            m=int(v[col["move"]])
            seq=[m,KEEP] if v[col["offer"]] else [m]
            direct=after.forced(ru,1,prefix,seq)
            self.assertEqual(bool(v[col["b5"]]),bool(direct["length"]))
            self.assertGreaterEqual(v[col["b5"]],v[col["c5"]])
            self.assertLessEqual(v[col["safeSites"]],v[col["safeSites0"]])
        with self.assertRaises(ValueError):
            trump.probe(rules(**V13),1,prefix)

    def test_two_kinds_of_confusion(self):
        def guess(a,b):
            return dict(answer=a,took=b,estimates={
                k:dict(change=b,tie=False,visited=4) for k in ("0","2","3","5")})
        t=reader.score_tempo([guess(True,True),guess(True,False),guess(False,False)])
        self.assertEqual(t["always"]["balanced"],.5)
        self.assertEqual(t["5"]["balanced"],.75)
        self.assertEqual(t["5"]["accuracy"],2/3)
        self.assertEqual(t["5"]["new"]+t["5"]["lost"],0)


class ImmediateMate(unittest.TestCase):
    def test_nearest_defense_prefers_the_same_piece(self):
        king=0x8000
        pawn=king+(5<<6)
        self.assertLess(move_distance(pawn,pawn+63),move_distance(pawn,king))
        self.assertLess(move_distance(pawn+7,pawn+15),move_distance(pawn+7,pawn+8))
        self.assertLess(move_distance(pawn,pawn+1),move_distance(pawn,PASS))

    def test_forced_capture_at_chess_to_go(self):
        path=Path(__file__).resolve().parents[1]/"reports/frontier-next/verified-capture-pure.json"
        exercises=json.loads(path.read_text(encoding="utf8"))["examples"]
        self.assertEqual(len(exercises),24)
        for q in exercises:
            ru=rules(**(dict(V13,limit2=0,crown=13,hold2=23) if q["edition"] else V13))
            a=scan_capture(ru,q["start"],q["prefix"]+[q["answers"][0],TO+1])
            last=a[-1]
            self.assertEqual(last[CAPTURE["ply"]],q["ply"])
            self.assertEqual(last[CAPTURE["actual"]],q["target"])
            self.assertEqual(last[CAPTURE["best"]],q["target"])
            self.assertEqual(last[CAPTURE["ties"]],len(q["answers"]))
            self.assertEqual(last[CAPTURE["played"]],1)
        self.assertEqual(last[CAPTURE["best"]],22)
        self.assertEqual(last[CAPTURE["bonus"]],3)
        self.assertEqual(last[CAPTURE["chess_take"]],1)

    def test_stop_at_the_first_eligible_chance(self):
        def row(ply,actor,n,quiet):
            r=np.zeros(len(FORCE),int)
            for k,v in zip(("ply","who","force","quiet"),(ply,actor,n,quiet)):
                r[FORCE[k]]=v
            return r
        chances=[row(29,1,1,1),row(30,0,2,1),row(33,1,1,0)]
        m=strike.matrix(2,.5,2,60,chances)
        np.testing.assert_array_equal(m[0,0],[.5,2,60,0,0])
        np.testing.assert_array_equal(m[1,1],[0,0,32,-1,1])
        np.testing.assert_array_equal(m[1,0],[1,0,35,1,1])
        np.testing.assert_array_equal(m[2,1],[1,0,31,1,2])
        np.testing.assert_array_equal(m[0,2],[0,0,32,-1,1])
        with self.assertRaises(ValueError):
            strike.matrix(2,.5,2,60,list(reversed(chances)))
        with self.assertRaises(ValueError):
            strike.matrix(0,.5,2,60,chances)


class LearnableTiming(unittest.TestCase):
    def test_that_different_games_are_used_as_controls(self):
        g=np.array([1,2,2,3,3,3,4,1,2,4,5,1])
        s=np.array([1]*7+[2]*4+[3])
        x=np.array([-1,0,-.5,1,0,1,-1,-1,1,1,0,.5])
        y=np.array([-1,.5,1,1,0,1,1,.5,1,-1,1,-.5])
        q,j=replicate.peer(x,y,g,s)
        self.assertEqual(q["excluded"],1)
        for row,missing in enumerate([0,1,2,3,4,5]):
            use=(g!=missing)&(s!=3)
            direct=np.mean(np.sign(x[use])*y[use])*.5
            reference=np.mean([np.mean(np.sign(x[use&(g!=g[i])&(s==s[i])]))*y[i]*.5 for i in np.flatnonzero(use)])
            np.testing.assert_allclose(j[row],[direct,reference,direct-reference],atol=1e-10)

    def test_common_strategy_is_not_position_specific(self):
        groups=np.arange(20)
        m=np.repeat([0,1],10)
        mode_rule=m*2-1
        q=replicate.both(mode_rule,mode_rule,groups,m)["symmetric"]
        self.assertEqual(q["same"]["value"],.5)
        self.assertEqual(q["gain"]["value"],0.)
        varied=(groups%2)*2-1
        self.assertGreater(replicate.both(varied,varied,groups,m)["symmetric"]["gain"]["value"],.49)
        self.assertLess(replicate.both(-varied,varied,groups,m)["symmetric"]["gain"]["value"],-.49)

    def test_connect_games_and_shared_boards(self):
        g,f=timing.partitions([1,1,2,3,4,5,6],list("abbcdef"))
        self.assertEqual(len(set(f)),5)
        self.assertEqual(len(set(g[:3])),1)
        self.assertEqual(len(set(f[:3])),1)
        with self.assertRaises(ValueError):
            timing.partitions([1,2,3,4,5],list("aabcd"))

    def test_hidden_results_do_not_change_their_rule(self):
        n=80
        e=np.zeros((n,len(timing.E)))
        e[:,timing.E["phase"]]=1
        features=dict(white=np.arange(n)%2)
        adv=np.where(features["white"],1.,-1.)
        folds=np.arange(n)%5
        first,trees=timing.predict(e,features,adv,folds)
        np.testing.assert_array_equal(first["visible"],adv>0)
        self.assertFalse(first["constant"].any())
        adv[folds==1]*=-1
        e[:,timing.E["actual"]]=1
        e[:,timing.E["score"]]=1
        second,after=timing.predict(e,features,adv,folds)
        self.assertEqual(trees[1],after[1])
        for key in first:
            np.testing.assert_array_equal(first[key][folds==1],second[key][folds==1])

    def test_small_leaves_and_ties(self):
        adv=np.array([1,-1]*29)
        features={"side":adv>0}
        self.assertFalse(timing.tree(features,adv,np.ones(58,bool)))
        self.assertEqual(timing.tree(features,adv,np.ones(58,bool),minimum=29),["side",True,False])


class Power(unittest.TestCase):
    def test_range_and_bands(self):
        self.assertEqual(equivalent(600),0)
        self.assertAlmostEqual(equivalent(4000),.4449,places=4)
        self.assertGreater(equivalent(8000),equivalent(8000,.01))
        self.assertLess(equivalent(8000,.01),equivalent(8000,.01,draw=.25))
        self.assertAlmostEqual(equivalent(6000,.01,center=.49),equivalent(6000,.01,center=.51))
        n=needed(.8,.01)
        self.assertLess(equivalent(n-1,.01),.8)
        self.assertGreaterEqual(equivalent(n,.01),.8)
        with self.assertRaises(ValueError):
            needed(.8,.03)


class PressureTests(unittest.TestCase):
    def test_cut_or_wait_with_just_one_safe_square(self):
        line=[33132,33117,33108,32939,33122,32948,33130,33129,33138,33083,32936,
              33121,32922,33045,33085,33139,33046,33005,32825,33120,32856]
        r=rules(**dict(V13,crown=13,hold2=23,limit2=0))
        a,_=trump.probe(r,2,line)
        detail=dict(table=a,step=22,actual=32781,change=False)
        obs=pressure.facts(detail)
        self.assertTrue(obs["actual"])
        self.assertEqual(obs["safe"],1)
        self.assertGreaterEqual(obs["safe0"],3)
        self.assertTrue(obs["actualVoluntarySqueeze"])
        detail["change"]=True
        self.assertEqual(pressure.facts(detail)["actual"],0)
        t=State(2,r)
        for token in line+[32781,KEEP]:
            self.assertIn(token,t.moves())
            t.apply(token)
        safe=[m for m,u in double.actions(t) if not narrow.lost(r,2,line+[32781,KEEP]+m,0)]
        self.assertEqual(safe,[[33018],[33146]])
        self.assertEqual({m[0]&63 for m in safe},{58})

    def test_forced_choices_are_not_unconditional_gains(self):
        records=[dict(branches=dict(D=[],S=[],R=[],H=[]),phase=2,known=False,band="unclear",
                      can_change=True) for _ in range(4)]
        def branch(v):
            return dict(score=v,cut=False,safe=True,escaped=True)
        def entry(v):
            return dict(D=branch(0),S=branch(v),R=branch(.5),H=branch(0))
        result=narrow.summary(records,dict(a50=[entry(1)for _ in records],b52=[entry(0)for _ in records]))
        self.assertEqual(result["all"]["SD"]["avg"]["value"],.5)
        self.assertEqual(result["all"]["SD"]["avg"]["n"],4)
        self.assertFalse(result["priority"])
        self.assertEqual(result["all"]["SW"]["n"],0)

    def test_crossing_is_a_distinct_optional_plan(self):
        trials=design.crossing()
        self.assertEqual(len(trials),48)
        self.assertEqual(len({rules(**x).tobytes()for x in trials.values()}),48)
        self.assertEqual(sum(x["komi"]==2 for x in trials.values()),6)
        for name,v in trials.items():
            if name!="v13":
                self.assertEqual(v["limit2"],0)
                self.assertEqual(v["hold1"],0)
                self.assertGreaterEqual(v["hold2"],3)
                self.assertEqual(v["hold2"]%2,1)
                self.assertGreater(v["crown"],0)


class InitialChoice(unittest.TestCase):
    def test_all_openings(self):
        r=dict(v13=V13)
        series=enumerate_jobs(r)
        self.assertEqual([sum(bool(a) and mode==m for _,mode,_,a in series) for m in range(3)],[40,385,24])
        e4=next(z for _,m,p,z in series if m==0 and z and notation(z)=="e2e4→go")
        d3=next(z for _,m,p,z in series if m==2 and z and notation(z)=="K@d3")
        second=enumerate_jobs(r,{"v13":{"chess":[e4],"go":[[PASS]],"reversi":[d3]}})
        self.assertTrue(any(m==1 and p==[PASS] and z==[PASS] for _,m,p,z in second))
        self.assertTrue(any(m==2 and p==d3 and z and notation(z)=="K@c3" for _,m,p,z in second))
        self.assertEqual(played(e4+d3,0),e4)
        self.assertEqual(played(e4+d3,len(e4)),d3)
        self.assertEqual(played(d3+e4,0),d3)

    def test_counter_selection(self):
        rows=[dict(action=[0x8000+k],score=s,ply=[n,n]) for k,s,n in (
            (1,[1,0],41),(2,[1,1],42),(3,[1,1],30),(65,[1,.5],14),(90,[None,1],1))]
        self.assertEqual([r["action"][0]&63 for r in candidates(rows,3)],[3,2,1])
        self.assertNotIn(rows[0],candidates(rows,3))


class ShortReading(unittest.TestCase):
    def test_equivalent_trials(self):
        raw=np.array([[0,23,12,1,0,2,6,2.5,1],[20,23,12,1,0,4,6,2.5,1]],float)
        self.assertEqual(len(np.unique(trial_features(raw,2),axis=0)),1)
        self.assertEqual(len(np.unique(trial_features(raw,1),axis=0)),2)
        x=np.array([[0.3],[1.],[1.],[.1],[.2],[.2]])
        y=np.c_[np.arange(6.),np.array([.2,.8,.2,.8,.3,.8])]
        gram=kernel(x,x)+.23*np.eye(6)
        def projection(a):
            inv=np.linalg.inv(a)
            z=inv.sum(1)
            return inv-np.outer(z,z)/z.sum()
        P=projection(gram)
        n,r=left_out(x,P,P@y)
        actual=[]
        for i,row in enumerate(x):
            keep=x[:,0]!=row[0]
            mat=gram[np.ix_(keep,keep)]
            w=np.linalg.solve(mat,np.ones(len(mat)))
            estimate=w@y[keep]/w.sum()+gram[i,keep]@projection(mat)@y[keep]
            actual.append(estimate-y[i])
        self.assertEqual(n,4)
        np.testing.assert_allclose(r,np.sqrt(np.mean(np.array(actual)**2,axis=0)))

    def test_earliest_reversi_release(self):
        def features(first=0,mode=2,heirs=0,hold=23,version=FEATURES,**kw):
            params=rules(**dict(V13,hold1=first,hold2=hold,limit2=0,crown=12,heirs=heirs,**kw))
            params[23]=VERSIONS[version]
            s=State(mode,params)
            grid=np.empty(NPL,np.uint64)
            feats=np.empty(NGL,np.float32)
            lib.st_feat(s.h,ptr(grid),ptr(feats))
            return feats
        for v in (0,1,2):
            np.testing.assert_array_equal(features(mode=v),features(1,mode=v))
            np.testing.assert_array_equal(features(mode=v,hold=0),features(1,mode=v,hold=1,spark=3,response=2))
        np.testing.assert_array_equal(features(20,spark=2),features(spark=4))
        self.assertFalse(np.array_equal(features(20,heirs=1),features(heirs=1)))
        self.assertFalse(np.array_equal(features(21),features()))
        self.assertFalse(np.array_equal(features(20,version="cycle-1"),features(version="cycle-1")))
        self.assertFalse(np.array_equal(features(12,mode=1),features(mode=1)))
        self.assertFalse(np.array_equal(features(12,mode=0),features(mode=0)))

    def test_keep_old_feature_version(self):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            d=Path(directory)
            self.assertEqual(feature_version(d),FEATURES)
            for version in VERSIONS:
                np.savez(d/"part.npz",cfg=json.dumps(dict(features=version)))
                self.assertEqual(feature_version(d),version)
            np.savez(d/"part.npz",cfg="{}")
            self.assertEqual(feature_version(d),"legacy")

    def test_unknown_is_not_defeat(self):
        a=np.array([1.,1.,-1.,-1.,1.,0.])
        b=np.array([-1.,1.,1.,np.nan,np.nan,np.nan])
        seen=np.ones(6,bool)
        for side in (1,-1):
            r=evidence(a,b,seen,side)
            self.assertEqual([r[k] for k in ("better","same","worse","unclear","possible")],[1,1,1,3,2])
            self.assertAlmostEqual(r["lo"],1/6)
            self.assertAlmostEqual(r["hi"],.5)
        statistic=accuracy(np.array([.1,.3,0,.4,.7,.1]),a,b)
        self.assertEqual(statistic["ties"],1)
        self.assertEqual(statistic["n"],2)
        self.assertEqual(statistic["balanced"],.75)
        self.assertIsNone(evidence(a,b,~seen,1)["lo"])
        self.assertIsNone(accuracy(a,abs(a),b)["balanced"])


class Specialization(unittest.TestCase):
    def test_seat_and_start(self):
        # 各人は自分の分野だけ勝つ。3番目の分野は引き分け。
        x=np.zeros((6*20,40))
        x[:,1]=np.tile([0,0,1,1,2,2],20)
        x[:,2]=np.tile([1,-1],60)
        x[:,3]=np.tile([1,-1,-1,1,0,0],20)
        d=assess(x,0,1)
        self.assertAlmostEqual(d["left"]["value"],.5)
        self.assertAlmostEqual(d["first_own"]["value"],1.)
        self.assertAlmostEqual(d["choice_effect"]["value"],.5)
        self.assertTrue(d["interval"])
        self.assertTrue(local_skill(x,0)["checked"])
        self.assertFalse(local_skill(x,1)["checked"])
        with_more=np.vstack([x,x[::6],x[::6]])
        self.assertAlmostEqual(assess(with_more,0,1)["left"]["value"],.5)
        x[0,4]=9
        self.assertFalse(assess(x,0,1)["interval"])
        self.assertFalse(local_skill(x,0)["checked"])

    def test_general_ability(self):
        # 複数分野で一様に強いだけでは専門性を確認済みにしない。
        x=np.zeros((60,40))
        x[:,1]=np.tile([0,0,1,1,2,2],10)
        x[:,2]=np.tile([1,-1],30)
        x[:,3]=x[:,2]
        self.assertFalse(local_skill(x,0)["checked"])
        self.assertAlmostEqual(assess(x,0,1)["choice_effect"]["value"],0.)
        self.assertFalse(assess(x,0,1)["point"])


class TeacherSets(unittest.TestCase):
    def test_uniform(self):
        t=teacher_sets
        data=bytearray()
        for i in range(45):
            j=len(data)
            size=i%7
            data.extend(bytes(t.START+4+size*4))
            t.MODE.pack_into(data,j+t.INDEX,*np.eye(3)[i%3])
            t.COUNTER.pack_into(data,j+t.START,size)
        offsets,modes=t.index(data)
        self.assertEqual(offsets[-1],len(data))
        groups=t.select(modes,12,89673)
        self.assertEqual(len(groups),4)
        self.assertEqual(np.bincount(modes[groups[3]]).tolist(),[4,4,4])
        for m,g in enumerate(groups):
            self.assertEqual(len(set(g)),12)
            np.testing.assert_array_equal(g,t.select(modes,12,89673)[m])
            if m<3:
                self.assertTrue(np.all(modes[g]==m))
                self.assertEqual(len(set(groups[3]) & set(g)),4)
        with self.assertRaises(ValueError):
            t.index(data[:-1])
        with self.assertRaises(ValueError):
            t.select(modes,18,89673)
        with self.assertRaises(ValueError):
            t.select(modes,10,89673)

def sequence(crown):
    s=State(2,rules(**dict(V13,crown=crown,nocheck=1,limit2=0,hold2=21)))
    line=[]
    for m in "Kd3 Kc3 Pb3 Pb2 Pb1 Pa1 Pc4 Pc1 Pc2 Pd2 Pd1 Pe1 Pa2 Pa3 Pf5 Pe2 Pf1".split():
        v=0x8000+64*"KQRBNP".index(m[0])+ord(m[1])-97+8*(int(m[2])-1)
        assert v in s.moves(),(m,s.moves(),s.info())
        s.apply(v)
        line.append(v)
        if s.info()["stage"]==1:
            break
    return s,line

class ChessOpportunity(unittest.TestCase):
    def test_five_from_start(self):
        for key in ("wave","v13"):
            path=Path(__file__).resolve().parents[1]/"reports"/"frontier-next"/f"five-pure-{key}.json"
            data=json.loads(path.read_text(encoding="utf8"))
            self.assertEqual(len(data["cases"]),data["found"])
            for item in data["cases"]:
                s=State(1,rules(**data["rule"]))
                for m in item["prefix"]:s.apply(m)
                self.assertEqual(witness(s)["tree"],item["tree"])
                with self.assertRaises(ValueError):
                    check_five(s,item["tree"][:-1]+[-1])

    def enter(self,moves):
        s=State(1,rules(**V13))
        a=moves.split()
        for i,m in enumerate(a):
            pos="abcdefgh".index(m[1])+8*(int(m[2])-1)
            t=0x8000+64*"KQRBNP".index(m[0])+pos
            self.assertIn(t,s.moves())
            s.apply(t)
            if s.info()["stage"]==1:
                s.apply(KEEP if i+1<len(a) else TO+2)
        self.assertEqual(s.info()["mode"],2)
        return s

    def test_proven_closed(self):
        for line,cause in [("Re4 Ke3 Rd3 Rd2 Ke2 Rc3 Nb3 Ne1 Ba1 Nf2 Qd4 Bc2 Pc4",1),
                           ("Qd5 Qa1 Rb2 Rc2 Rc3 Rb3 Kc1 Kd2",2)]:
            s=self.enter(line)
            before=s.board()
            a=door(s,rules(**V13),1)
            self.assertEqual(door_label(a),"closed")
            self.assertEqual(a[2],cause)
            b=door(s,rules(**dict(V13,limit2=0,crown=1)),1)
            self.assertEqual(door_label(b),"forced")
            self.assertEqual(b[8],1)
            self.assertEqual(s.board(),before)

    def test_last_turn_precedes_release(self):
        s=self.enter("Qa8 Rd5 Ra7 Re5 Bh1 Nf5 Rg1 Ph8 Ba1 Ph7 Nf1 Bh6 Na6 Pd7 Pc4 Kg5 Kh4 Qh5 Ph2 Ng8 "
                     "Ph3 Pg7 Pb8 Pf8 Pa5 Pe8 Pe1 Pg6 Pa4 Pf7 Pd1 Pg4 Pc1 Pd8 Pb1 Pc8 Pb7 Bc5 Pb5 Pc6 Pb6 "
                     "Pc7 Pe3 Pa3 Pb4 Pb3 Pc3 Pg3 Pb2 Pd4 Pd3 Pf3 Pe4")
        for h in (22,23):
            r=dict(V13,limit2=0,crown=13,hold2=h)
            a=door(s,rules(**r),1)
            self.assertEqual(a[5],11)
            self.assertEqual(a[2],3)
            self.assertEqual(door_label(a),"closed")
            self.assertEqual(door_label(door(s,rules(**dict(r,spark=3)),1)),"forced")

    def test_denied_is_not_closed(self):
        s=self.enter("Qa1 Qh8 Rh1 Ba8 Ra2 Ph7 Ph5 Rh6 Pa3 Nh3 Ng1 Bg5 Pb8 Rf1 Pf2 Pa7 Bb7 Pb2")
        r=rules(**dict(V13,limit2=0,crown=13,hold2=5))
        self.assertEqual(door_label(door(s,r,1)),"undecided")
        self.assertEqual(door_label(door(s,r,32768)),"deniable")
        with self.assertRaises(ValueError):
            door(State(2,r),r,500)


class Study(unittest.TestCase):
    def test_role_split(self):
        line=np.array([12,TO+1,45,TO+2,99],np.uint16)
        x=np.zeros((6,40))
        x[:,1]=[0,0,1,1,2,2]
        x[:,7]=3
        x[:,26]=1
        x[:,25]=np.arange(6)
        self.assertEqual(before_fixed(x[0],line),line[:4].tobytes())
        y=x.copy()
        y[:,3]=[1,0,-1,-1,1,1]
        y[-1,4]=9
        d=delta(x,y,np.array([True,True,False,False,True,False]))
        self.assertEqual(d["gain"]["value"],0)
        self.assertEqual(d["cut"],1)
        self.assertEqual(d["by_start"][1]["value"],-.5)
        self.assertAlmostEqual(d["common_gain"]["value"],1/3)
        with self.assertRaises(ValueError):
            delta(x,y[::-1],np.ones(6,dtype=bool))
        with self.assertRaises(ValueError):
            before_fixed(x[0],line[:3])

    def test_equivalent_input(self):
        from frontier.invariance import SAME,observations
        for key,start,a,b in SAME:
            pos,x=observations(start,a,[()])
            pos2,y=observations(start,b,[()])
            self.assertEqual(pos,pos2)
            np.testing.assert_array_equal(x[0][1],y[0][1],err_msg=key)
            _,x=observations(start,a,[()],True)
            _,y=observations(start,b,[()],True)
            self.assertFalse(np.array_equal(x[0][1],y[0][1]),key)
        # 同じ設定差でも、囲碁開始からはリバーシへの入口とチェス移行時の安全は有効。
        for _,_,a,b in SAME[:3]:
            _,x=observations(1,a,[()])
            _,y=observations(1,b,[()])
            self.assertFalse(np.array_equal(x[0][1],y[0][1]))

    def test_feature_resume(self):
        from tempfile import TemporaryDirectory
        from frontier.arena import FEATURES,feature_version
        with TemporaryDirectory() as loc:
            d=Path(loc)
            self.assertEqual(feature_version(d),FEATURES)
            self.assertEqual(feature_version(d,True),"legacy")
            (d/"pieces").mkdir()
            np.savez(d/"pieces"/"partial.npz",cfg="{}")
            self.assertEqual(feature_version(d),"legacy")
            np.savez(d/"pieces"/"partial.npz",cfg=json.dumps(dict(features=FEATURES)))
            self.assertEqual(feature_version(d),FEATURES)
            with self.assertRaises(ValueError):
                feature_version(d,True)

    def test_pairs(self):
        # 行、列に優位な純戦略がない2種類、重複戦略、じゃんけん、非対称な表。
        for pay,d in [([[0,1],[1,0]],.5),([[0,1,1],[1,0,0]],.5),
                      ([[.5,1,0],[0,.5,1],[1,0,.5]],.5),([[.8,.7],[.2,.1]],.7)]:
            a=np.array(pay)
            p,q,v=solve(a)
            self.assertAlmostEqual(v,d)
            self.assertAlmostEqual((p@a).min(),d)
            self.assertAlmostEqual((a@q).max(),d)
        # 同じ組を両視点から見る。1が最善なら両側から見た差は正。
        z=detail(np.repeat(np.array([[[.5,.25],[.75,.5]]]),80,axis=0),[0,1])
        self.assertEqual(z["options"][1]["as_either"]["value"],.25)
        self.assertEqual(z["out_of_fold"]["reply_first"],.25)
        self.assertEqual(z["out_of_fold"]["reply_second"],.25)
        self.assertEqual(z["out_of_fold"]["versus_mix"],.5)
        rng=np.random.default_rng(137)
        for n in range(2,7):
            for _ in range(8):
                m=rng.integers(0,8,size=(n,n))/7
                p,q,v=solve(m)
                self.assertAlmostEqual((p@m).min(),v)
                self.assertAlmostEqual((m@q).max(),v)

    def test_archived_mate(self):
        file=Path(__file__).resolve().parents[1]/"reports"/"frontier-next"/"mate-wave-c8h19n0.json"
        data=json.loads(file.read_text(encoding="utf8"))
        sample=data["cases"][0]
        s=State(1,rules(**data["rule"]))
        for token in sample["before"]:
            self.assertIn(token,s.moves())
            s.apply(token)
        self.assertEqual(s.info()["ply"],60)
        self.assertEqual(s.info()["phasePly"],40)
        self.assertEqual(s.info()["turn"],1)
        self.assertEqual(s.board().count("k"),2)
        self.assertEqual(s.board().count("K"),0)
        self.assertEqual(mates(s),{33101:2})
        result=prove_mate(s,33101,2)
        self.assertEqual(json.loads(json.dumps(result)),sample["answers"]["33101"])
        self.assertNotIn(sample["recorded"],mates(s))
        self.assertEqual(sample["recorded"],sample["continuation"][0])
        for token in sample["continuation"]:
            self.assertIn(token,s.moves())
            s.apply(token)
        self.assertEqual((s.info()["ply"],s.info()["winner"],s.info()["reason"]),(94,0,2))

    def test_many_pawns(self):
        rng=np.random.default_rng(0)
        s=State(1,rules(**V13))
        placed=[0,0]
        for i in range(144):
            self.assertEqual(s.info()["stage"],0)
            side=s.info()["turn"]
            kind=0 if i<2 else 5
            moves=s.moves()
            legal=moves[(moves<PASS)&((moves>>6&7)==kind)]
            move=int(rng.choice(legal)) if len(legal) else PASS
            self.assertIn(move,moves)
            placed[side]+=int(move!=PASS and kind==5)
            s.apply(move)
            if s.info()["stage"]==1:
                self.assertIn(KEEP,s.moves())
                s.apply(KEEP)
        self.assertGreater(min(placed),56)

    def test_sight(self):
        from frontier.sight import scan, classify, summarize
        file=Path(__file__).resolve().parents[1]/"reports"/"frontier-next"/"mate-wave-c8h19n0.json"
        data=json.loads(file.read_text(encoding="utf8"))
        case=data["cases"][0]
        row=np.zeros(len(C))
        row[C["start"]]=1
        row[C["result"]]=-1
        row[C["reason"]]=2
        turns,won,found,first=scan(data["rule"],row,np.asarray(case["before"]+case["continuation"],np.uint16))
        self.assertGreaterEqual(won,1)
        self.assertEqual(first["result"],-1)
        self.assertNotEqual(first["choice"],"found")
        self.assertEqual(classify(33101,False,{33101:2}),"held")
        self.assertEqual(classify(33101-64,True,{33101:2}),"kind")
        d=summarize([dict(turns=turns,won=won,found=found,first=first,cut=False),
                     dict(turns=0,won=0,found=0,first=None,cut=False)])
        self.assertEqual([d["games"],d["reached"],d["missed_lost"],d["rate"]["value"]],[2,1,1,.5])

    def test_portions(self):
        for n,k,budget in [(18,106,3200),(120,99,2100),(18,106,0),(8,2,1)]:
            parts=list(portions(n,k,budget))
            ids=[i for off,num in parts for i in range(off,off+3*k*num)]
            self.assertEqual(ids,list(range(n*k*3)))
            self.assertTrue(all(num>0 and not num%2 for _,num in parts))
        def jobs(count,offset):
            r=Runner.__new__(Runner)
            r.h=lib.fr_new(count,1,1,645)
            r.b=[]
            lib.fr_research(r.h,8321)
            r.config(sims=3,keep=1,noise_plies=16)
            r.jobs([(rules(**V13),i,2,i%2) for i in range(count)],loop=False)
            if offset:
                r.prefixes([()]*count,range(offset,offset+count),[-1]*count)
            arrays=[np.zeros(shape,dtype) for shape,dtype in [((count,NPL),np.uint64),((count,NGL),np.float32),
                    ((count,MAXL),np.uint16),(count,np.uint16),(count,np.uint8)]]
            val=np.zeros(count,np.float32)
            logit=np.zeros((count,MAXL),np.float32)
            for step in range(6000):
                if not lib.fr_step(r.h,0,ptr(val),ptr(logit),MAXL,*map(ptr,arrays)):
                    break
            x=r.results()
            self.assertEqual(len(x),count)
            return [r.line(int(i)).tolist() for i in np.argsort(x[:,C["uid"]])]
        self.assertEqual(jobs(6,0),jobs(4,0)+jobs(2,4))

    def test_discs(self):
        # 短い盤は通常のゲーム状態をコピーして全合法手をたどった値とも突き合わせる。
        def walk(state,root):
            if state.info()["stage"]==2:
                d=sum(c.isupper()-c.islower() for c in state.board())
                return d if root==0 else -d
            values=[]
            for move in state.moves():
                nxt=state.copy()
                nxt.apply(move)
                values.append(walk(nxt,root))
            return (max if state.info()["turn"]==root else min)(values)
        rng=np.random.default_rng(7102)
        with self.assertRaises(ValueError):
            squares(State(2,rules(**V13)))
        num=passes=0
        for _ in range(12):
            s=State(2,rules(**dict(V13,changes=0)))
            while s.info()["stage"]!=2:
                if s.board().count('.')<=5:
                    data=squares(s)
                    root=s.info()["turn"]
                    for move in s.moves():
                        t=s.copy()
                        t.apply(move)
                        key=64 if move==PASS else int(move&63)
                        num+=1
                        passes+=int(key==64)
                        replies=[]
                        for reply in t.moves():
                            if reply!=PASS:
                                u=t.copy()
                                u.apply(reply)
                                replies.append(walk(u,root))
                        self.assertEqual(data[key],(walk(t,root),len(replies),
                            sum(x>=0 for x in replies),sum(x>0 for x in replies)))
                s.apply(rng.choice(s.moves()))
        self.assertGreater(num,100)
        self.assertGreater(passes,0)

    def test_survey(self):
        # 合成データ。回答の有無と、そこまで手が進んだかの区別。
        ver=dict(id="test",chessMinimum=10,secondFrom=21,komi=2.5,bothSafe=True,reversiPoints=5)
        turns=[{"move":{"type":"move","from":12,"to":28},"change":"go"},
               {"move":{"type":"pass"}},{"move":{"type":"pass"}}]
        time=dict(movesMs=[1000,2000,5000],elapsedMs=5000)
        replies={"W":dict(settled=1,enjoyed=5,behind=False,changes=[dict(ply=1,understood=2,surprise=4,clear=3)]),
                 "B":dict(settled=2,behind=True,options=2)}
        row=(["chess","go"],turns,"goScore",time,replies)
        x=evaluate(ver,[row,row[:4]+({"W":{},"B":{}},)])
        self.assertEqual(x["count"],{"games":2,"analyzed":1,"no_reply":1})
        self.assertEqual(sum(p["n"] for p in x["tailSeconds"].values()),1)
        self.assertEqual(next(iter(x["tailSeconds"].values()))["mean"],3.)
        actor=next(v for k,v in x["switches"].items() if k.startswith("actor"))
        self.assertEqual((actor["surprise"]["mean"],actor["2"]["mean"],actor["3"]["n"]),(4.,1.,0))
        cut=evaluate(ver,[(row[0],turns[:2],"resign",dict(time,movesMs=[1000,2000]),replies)])
        self.assertEqual(cut["count"]["analyzed"],1)
        q=np.zeros(10)
        q[4:6]=[.11,.14]
        self.assertEqual(classify(q),"3")
        q[5]=.02
        self.assertEqual(classify(q),"faded")

    def test_screen(self):
        a=dict.fromkeys(AXES,0.1)
        self.assertTrue(dominates(a,dict(a,dead=.2)))
        self.assertFalse(dominates(a,dict(a,dead=.2,thin=.09)))
        self.assertFalse(dominates(a,dict(a,miss=None)))
        self.assertFalse(dominates(a,dict(a,transparent=.3)))
        self.assertTrue(dominates(a,dict(a,transparent=None,dead=.3)))
        self.assertFalse(dominates(a,a))

    def test_early_capture(self):
        # e4 d5 exd5。駒を取った本人だけ、この手に限り待ち時間を省略。
        for spark in (0,3,-3):
            rule=rules(**dict(V13,limit2=0,hold1=25,hold2=25,spark=spark))
            s=State(0,rule)
            for f,t in [(12,28),(51,35),(28,35)]:
                self.assertEqual(s.info()["stage"],0)
                self.assertIn(f+64*t,s.moves())
                s.apply(f+64*t)
            self.assertEqual(s.info()["stage"],int(spark>0))
            if spark>0:
                self.assertIn(TO+1,s.moves())
                self.assertIn(KEEP,s.moves())
                s.apply(KEEP)
                s.apply(52+64*44)   # e7 e6
                self.assertEqual(s.info()["stage"],0)

    def test_natural_before_threshold(self):
        for spark,heirs in ((1,1),(1,0),(2,1)):
            s=State(2,rules(**dict(V13,limit2=0,hold1=12,crown=15,heirs=heirs,spark=spark)))
            for m in (0x8000+19,0x8000+34):   # Kd3 Kc5
                self.assertIn(m,s.moves())
                s.apply(m)
            self.assertEqual(s.info()["stage"],int(heirs and spark==1))

    def test_reply(self):
        # 白のexd5に続いて黒がe6。早期解禁は指定した手だけに生じる。
        for response in (0,1,2):
            rule=rules(**dict(V13,limit2=0,hold1=25,hold2=25,spark=3,response=response))
            s=State(0,rule)
            observed=[]
            for f,t in [(12,28),(51,35),(28,35),(52,44),(6,21)]:
                self.assertIn(f+64*t,s.moves())
                s.apply(f+64*t)
                can=s.info()["stage"]==1
                observed.append(can)
                if can:
                    self.assertIn(TO+1,s.moves())
                    self.assertIn(KEEP,s.moves())
                    s.apply(KEEP)
            self.assertEqual(observed,[False,False,response!=1,response!=0,False])

    def test_gates(self):
        self.assertTrue(point([.47,.50,.48])["point_ok"])
        self.assertFalse(point([.47,.530,.5])["point_ok"])
        self.assertFalse(point([.529,.499,.4989])["point_ok"])
        with self.assertRaises(ValueError): point([.5,.5,np.nan])
        z=np.zeros((9000,len(C)))
        z[:,C["start"]]=np.arange(len(z))%3
        z[:,C["final"]]=np.arange(len(z))%3
        z[:,C["result"]]=np.arange(len(z))%2*2-1
        self.assertTrue(gates(z,C)["conditional_balance"])
        z[0,C["reason"]]=9
        self.assertFalse(gates(z,C)["conditional_balance"])
        self.assertEqual(gates(z,C)["first"][0]["cut"],1)
        self.assertFalse(gates(z[:60],C)["conditional_balance"])
        self.assertIsNone(opening_sensitivity(z,C,[np.array([1,KEEP])]*len(z))["gap_bound"])
        z[:,C["judged"]]=np.nan
        self.assertIsNone(calibration(z)["all"]["bias"])

    def test_clusters(self):
        a=clustered_moments([1,1,0,0],[0,0,1,1])
        self.assertAlmostEqual(a["se"],.5)
        self.assertEqual(a["effective_n"],2)
        self.assertIsNone(clustered_moments([1,1],[0,0])["se"])
        d=compare(np.array([[1,0,0],[0,.5,1]]),np.arange(2))
        self.assertAlmostEqual(d["now"]["value"],.25)
        self.assertAlmostEqual(d["later"]["value"],-.25)
        self.assertAlmostEqual(d["total"]["value"],0)

    def test_tail(self):
        v=np.zeros((7,len(V)))
        for name in ("material","positional"):
            v[:,V[name]]=[.9,.9,.9,.6,.91,.91,.91]
        self.assertEqual(trailing(v),(3,1))
        self.assertEqual(trailing(v[:-1]),(0,0))
        v[-1,V["material"]]=.01
        self.assertEqual(trailing(v),(0,0))

    def test_crown_and_offer(self):
        locked,_=sequence(0)
        self.assertEqual(locked.info()["stage"],0)
        for k in [10,-21]:
            s,line=sequence(k)
            self.assertEqual(len(line),17)
            self.assertEqual(s.info()["stage"],1)
            initial=s.board()
            x=probe(s,TO,2)
            self.assertTrue(np.isfinite(x).all())
            self.assertEqual(initial,s.board())
            s.apply(TO)
            self.assertEqual(s.info()["mode"],0)
            self.assertEqual(s.board().count('k'),1)
            self.assertEqual(s.board().count('K'),1)
            self.assertEqual([x.isupper() for x in initial],[x.isupper() for x in s.board()])
            self.assertEqual([x=='.' for x in initial],[x=='.' for x in s.board()])

    def test_reply_pairs(self):
        from frontier.reply import NAMES,effect
        # 8つの条件を同じ乱数で指したら独立な8標本には数えない。
        block=np.zeros((10,3,len(NAMES)))
        block[:5,1,0]=1
        ok=np.ones((10,3),bool)
        ok[9,0]=False
        row=effect([block.copy() for _ in range(8)],ok)
        self.assertEqual(row["by_start"][0]["n"],9)
        self.assertEqual(row["by_start"][1]["n"],10)
        self.assertEqual(row["by_start"][1]["value"],.5)
        self.assertAlmostEqual(row["by_start"][1]["se"],1/6)
        self.assertEqual(row["two"]["n"],29)

    def test_forecast(self):
        from frontier.searchplan import features,estimate
        x=np.array([[0,24,12,1,0,2,6,2.5,1],[0,25,12,1,0,4,6,2.5,1],
                    [8,23,13,1,0,2,6,2.5,2],[8,23,13,1,0,2,6,2.5,0]],float)
        self.assertTrue(np.array_equal(*features(x[:2],2)))
        self.assertTrue(np.array_equal(*features(x[:2],0)))
        self.assertFalse(np.array_equal(*features(x[:2],1)))
        self.assertFalse(np.array_equal(*features(x[2:],0)))
        y=np.array([[.2],[.4],[.5],[.3]])
        hit,d=estimate(x,y,x,1,.15,np.full(len(x),.04))
        loo=[]
        for i in range(len(x)):
            idx=np.arange(len(x))!=i
            p,_=estimate(x[idx],y[idx],x[[i]],1,.15,np.full(idx.sum(),.04))
            loo.append((p[0,0]-y[i,0])**2)
        self.assertAlmostEqual(np.sqrt(np.mean(loo)),d["leave_one_out"][0])

    def test_paired_positions(self):
        from frontier.precompare import paired
        # 同じ局の3場面は合わせて1票。1系列でも打ち切った局面は全枝から除く。
        y=np.array([[[1,0,.5,1]]*2]*3+[[[0,1,1,0],[1,0,0,1]],[[1,0,0,0],[1,np.nan,1,1]]])
        s=paired(y,np.array([8,8,8,9,10]))
        self.assertEqual([s[k] for k in ("sampled","cut","games","switch_better","opposite")],[5,1,2,1,1])
        self.assertEqual(s["models"][0]["now"]["value"],0)
        self.assertEqual(s["models"][1]["now"]["value"],1)
        self.assertEqual(s["pooled"]["delay"]["value"],-.5)

    def test_preferences(self):
        from frontier.preference import holdout, region, fixed_mean
        identity=region(np.eye(3))
        self.assertAlmostEqual(identity["area"],.16)
        self.assertTrue(np.allclose(identity["spans"],[[.2,.6]]*3))
        self.assertEqual(region([[.5,.5,0]]*3)["spans"],[None]*3)
        self.assertEqual(region([[.2,.2,.6]]*3)["area"],1)
        # 前半の1位が同率なら半分ずつ。後半では選ばなかった開始だけが勝ち。
        d,g=holdout([[.5,.5,0],[1,1,1],[0,0,1],[0,0,1]])
        self.assertEqual(d["p"],[.5,.5,0])
        self.assertAlmostEqual(d["over_equal"]["value"],-1/3)
        self.assertEqual(fixed_mean([g,-g])["se"],0)
        with self.assertRaises(ValueError):
            holdout([[1,0,1]])

    def test_crossing(self):
        from frontier.precompare import transfer
        # 1局で最善を選択、もう1局では2系列が反対の手を選ぶ。後知恵なら全て勝ちになる例。
        x=np.array([[[1,0,.5,1]]*2]*2+[[[0,1,1,0],[1,0,0,1]],[[1,0,0,0],[1,np.nan,1,1]]])
        s=transfer(x,np.array([1,1,2,3]))
        self.assertEqual((s["games"],s["omitted"],s["score"]["value"]),(2,1,.5))
        self.assertEqual(s["over_best"],-.25)
        self.assertFalse(s["both_positive"])
        tie=transfer(np.array([[[1,0,0,0],[.5,.5,0,0]]]),np.array([12]))
        self.assertEqual(tie["switch"]["value"],.75)
        self.assertEqual(tie["score"]["value"],.5)

    def test_leverage(self):
        from frontier.leverage import through_reply
        prefix=[100,KEEP]
        for move in ([PASS],[300,TO+2],[450,KEEP]):
            self.assertEqual(through_reply(prefix+move+[499,KEEP],2),prefix+move)
        with self.assertRaises(ValueError):
            through_reply(prefix+[TO],2)
        with self.assertRaises(ValueError):
            through_reply(prefix,2)

    def test_premove(self):
        from frontier.initiative import scan, I
        # 初手に宣言可、手番側は白。相手には宣言権が残る。待機の制約は1手限り。
        cfg=dict(V13)
        r=Runner.__new__(Runner)
        r.h=lib.fr_new(4,1,1,34)
        r.b=[]
        lib.fr_research(r.h,90211)
        r.config(sims=3,keep=1,noise_plies=0)
        r.jobs([(rules(**cfg),i,0,1) for i in range(4)],loop=False)
        drop=[-2,-3,0,-1]
        with self.assertRaises(ValueError):
            r.prefixes([[]]*4,[1]*4,[-4,-3,0,-1])
        r.prefixes([[]]*4,[1]*4,drop)
        arrays=[np.zeros(shape,dtype) for shape,dtype in
                [((4,NPL),np.uint64),((4,NGL),np.float32),((4,MAXL),np.uint16),(4,np.uint16),(4,np.uint8)]]
        val=np.zeros(4,np.float32)
        logit=np.zeros((4,MAXL),np.float32)
        for step in range(6000):
            n=lib.fr_step(r.h,0,ptr(val),ptr(logit),MAXL,*map(ptr,arrays))
            if not n: break
        x=r.results()
        self.assertEqual(len(x),4)
        for i,row in enumerate(x):
            k=int(row[0])
            played=r.line(i)
            if k==0: self.assertEqual(played[1],TO+1)
            if k==1: self.assertEqual(played[1],KEEP)
            if k==2: self.assertLess(played[1],KEEP)
            check(cfg,played,row,0,drop[k])
            if k==2: continue
            first=scan(rules(**cfg),0,played)[0]
            self.assertEqual([first[I[c]] for c in ("active","side","phase","mode","can","wait")],
                             [1,0,1,0,1,1])
        # 初手にまだ宣言できないルールの場合、今切る枝は作れない。
        r.jobs([(rules(**dict(cfg,hold1=3)),0,0,1)],loop=False)
        with self.assertRaises(ValueError): r.prefixes([[]],[1],[-2])

    def test_depth_effort(self):
        settings=dict(pro=None,judge=[20000,10,16],consult=0,sims=16,noise=1)
        core,limits=normalized_settings(settings,None)
        self.assertIsNone(limits)
        cfg=dict(settings,pro=[4000,7,3],judge=[12000,8,8])
        end,limits=normalized_settings(cfg,limits)
        self.assertEqual(core,end)
        self.assertEqual(end,{"noise":1})
        with self.assertRaises(ValueError):
            normalized_settings(dict(cfg,judge=[20000,10,16]),limits)
        with self.assertRaises(ValueError):
            normalized_settings(dict(cfg,pro=[5000,8,4]),limits)

    def test_guard_and_counter(self):
        evidence=Path(__file__).resolve().parents[1]/"reports/frontier-next/line-frontier-b1-b64.json"
        win=json.loads(evidence.read_text(encoding="utf8"))["wins"][4]
        ru=dict(V13,crown=13,hold2=23,limit2=0)
        s=State(2,rules(**ru))
        prefix=[]
        for move,change in win["turns"][:win["where"]]:
            s.apply(move)
            prefix.append(move)
            if s.info()["stage"]==1:
                m=TO+change if change is not None else KEEP
                s.apply(m)
                prefix.append(m)
        for h in [0,1,3,5,23]:
            last=scan_proof(rules(**dict(ru,hold2=h)),2,prefix)[-1]
            f=dict(zip(FORCE,last.tolist()))
            self.assertEqual(f["ply"],31)
            self.assertEqual(f["static"],1)
            self.assertEqual(f["force"],int(h>1))
            if h>1:
                self.assertEqual(f["quiet"],1)
                self.assertEqual(f["answers"],42)
                self.assertEqual(f["options"],9)
                self.assertEqual(f["escape"],4)
                self.assertEqual(f["escape_squares"],4)
                self.assertEqual(f["preempt"],0)

    def test_second_rule(self):
        q=dict(V13,crown=13,limit2=0)
        plans={"a":dict(q,hold2=3),"b":dict(q,hold2=11),"c":dict(q,hold2=21),
               "d":dict(q,hold2=3,crown=12),"old":V13}
        combos,discount=paths.sets(plans)
        self.assertEqual(len(combos),28)
        self.assertEqual((discount==1).sum(),4)
        self.assertTrue(all(3 not in t or (t==3).all() for t in combos))
        # 3つ目の値は、リバーシからの2番目のルールであるチェスでの待ち時間。
        z=np.zeros((1,4,5,3,6))
        z[:,:,:,:,0]=10
        z[:,:,:,:,2]=3
        for i in range(3):
            z[:,:,i,i,2]=5
            z[:,:,:,i,3+i]=10
        stats=paths.report(plans,{"a":None},z)
        self.assertEqual(stats[2]["choice"]["when"],{"chess":21,"go":3,"reversi":11})
        self.assertEqual(stats[0]["apparent_passes"],0)
        self.assertEqual(stats[2]["apparent_passes"],1)
        self.assertLess(stats[2]["out_of_fold"]["a"]["excess"],0)
        z[:,:,1,1,1]=1
        z[:,:,1,1,4]=9
        self.assertEqual(paths.report(plans,{"a":None},z)[2]["apparent_passes"],0)

    def test_final_komi(self):
        x=np.zeros((5,len(C)))
        x[:,C["start"]]=[0,1,2,0,1]
        x[:,C["final"]]=[1,1,1,2,0]
        x[:,C["score"]]=[.5,.5,-.5,0,0]
        x[:,C["result"]]=[1,-1,1,0,1]
        np.testing.assert_array_equal(rescore(x,V13,2.5,0,0),x[:,C["result"]])
        np.testing.assert_array_equal(rescore(x,V13,2.,.5,0),[0,0,1,1,1])
        np.testing.assert_array_equal(rescore(x,V13,2.5,.5,1),[-1,-1,1,-1,1])
        x[0,C["reason"]]=9
        with self.assertRaises(ValueError):
            rescore(x,V13,2.5,0,0)

    def test_domain_qualification(self):
        from frontier.domains import choose,skill,metrics,PAIRS
        x=np.zeros((120,6))
        x[:,1]=x[:,5]=np.repeat([0,1,2],40)
        x[:,2]=np.arange(len(x))%2
        x[:,3]=2*x[:,2]-1
        self.assertTrue(skill(x)["passed"])
        x[0,4]=9
        a=metrics(x,[0])
        self.assertAlmostEqual(a["low"]["value"],39/40)
        self.assertEqual(a["high"]["value"],1.)
        x[40:80,3]=0
        self.assertFalse(skill(x)["passed"])
        p={k:dict(passed=True,gap=.15,points=[.6,.6,.75]) for k in PAIRS}
        p["1-3"]=dict(passed=False,gap=0.,points=[.51]*3)
        p["2-0"]=dict(passed=True,gap=.02,points=[.62,.60,.61])
        self.assertEqual(choose(p),"2-0")
        for v in p.values():v["passed"]=False
        self.assertIsNone(choose(p))

    def test_domains_evaluator_assignment(self):
        import torch
        from frontier.play import Domains
        d=Domains([0,2])
        x=torch.eye(3).repeat((2,1))
        who=np.array([0,0,0,1,1,1],np.uint8)
        np.testing.assert_array_equal(d.select(who,x,np.arange(6)),[1,0,0,0,0,1])
        np.testing.assert_array_equal(who,[0,0,0,1,1,1])
        self.assertEqual(d.calls.sum(),6)
        self.assertEqual(d.calls[:,:,1].sum(),2)
        np.testing.assert_array_equal(d.select(who,x,np.array([1,2,5])),[0,0,0,0,0,1])
        self.assertEqual(d.calls.sum(),9)
        with self.assertRaises(ValueError):
            Domains([4,1])
        with self.assertRaises(ValueError):
            d.select(who,x*2,np.arange(6))

    def test_reading_does_not_invent_a_win_before_a_proof(self):
        from frontier.legible import labels
        x=np.array([[[4,3,550,2],[-1,0,2,2]],[[0,2,60000,1],[0,5,300,2]]])
        np.testing.assert_array_equal(labels(x,2),[[0,-1],[0,0]])
        np.testing.assert_array_equal(labels(x,3),[[0,-1],[2,0]])
        np.testing.assert_array_equal(labels(x,5),[[1,-1],[2,0]])
        x[0,0,1]=2
        with self.assertRaises(ValueError):
            labels(x,5)

    def test_shortlist_independent_units(self):
        from frontier.shortlist import estimate,observations,outcome
        x=np.zeros((2,4,3,6),np.int32)
        x[:,:,:,3]=np.array([1,-1,1,-1])[None,:,None]
        x[0,:,:,5]=np.array([0,1,2,2])[:,None]
        x[1,:,:,5]=np.array([2,0,1,1])[:,None]
        s=observations(x)
        self.assertEqual(s.shape,(2,4,5))
        mu,var,n=estimate([s])
        self.assertEqual(n,4)
        np.testing.assert_allclose(var[:,:2],1/12)
        np.testing.assert_allclose(mu[:,:2],.5)
        r=outcome([[s],[s,s],[s]])
        self.assertEqual(r["allocations"],[4,8,4])
        self.assertTrue(r["all_pass"])
        self.assertGreater(r["max_risk"],0)
        x[0,0,:,4]=9
        r=outcome([[observations(x)],[s],[s]])
        self.assertAlmostEqual(r["models"][0]["low"][0],.25)
        self.assertAlmostEqual(r["models"][0]["high"][0],.5)
        self.assertFalse(r["all_pass"])
        self.assertAlmostEqual(sum(r["models"][0]["finals"]),11/12)
        with self.assertRaises(ValueError):
            estimate([s[:,:1]])

    def test_shortlist_limits_and_reservations(self):
        from frontier.design import openhand,crossing,deuce,plain
        from frontier.shortlist import risk,select,signature,CONTROL
        a=np.array([[p,p,.20,.5,.3] for p in (.5,.52,.53)])
        self.assertTrue(risk(a,0*a)["point"])
        a[0,:2]-=.001
        self.assertFalse(risk(a,0*a)["point"])
        opts={}
        ids={}
        for make in (openhand,crossing,deuce,plain):
            for k,r in make().items():
                if ids.setdefault(signature(k,r),k)==k:
                    opts[k]=r
        dummy=dict(max_risk=.08,pooled=dict(worst=.02),never=.5,floor=.25,gap=.01)
        seats=select(opts,dict.fromkeys(opts,dummy))
        self.assertEqual(len(seats),16)
        self.assertEqual([k for k,v in seats.items() if v=="control"],list(CONTROL))
        for reason in ("pooled","simple","access","timing"):
            self.assertEqual(list(seats.values()).count(reason),2)
        self.assertEqual(list(seats.values()).count("robust"),4)

    def test_checkline_minimax(self):
        from frontier.checkline import under,strategy,report_outcomes
        # 白2でAかB。Aは1通り高い点が出ても、黒がもう一つの手を選べる。
        parents=[-1,0,0,1,1,2,3,4,5,5]
        depth=[1,2,2,3,3,3,4,4,4,4]
        x=np.zeros((len(parents),11),np.int32)
        x[:,0],x[:,1],x[:,2],x[:,3]=parents,depth,3,1
        x[6:,10]=[5,9,6,7]
        z=np.zeros((len(x),4),np.int32)
        z[6:]=[[1,20,1,1],[2,2,2,1],[5,4,3,1],[1,4,1,1]]
        self.assertEqual(under(x,z[:,3]>0,3,4),[1,2,3,4])
        self.assertEqual(under(x,z[:,1]>=4,3,4),[1,1,2,3])
        self.assertEqual(under(x,z[:,1]>=4,3,3)[0],0)
        _,best=strategy(x,z)
        self.assertEqual((best[0],best[1],best[2],best[5]),(2,4,5,9))
        marks=np.zeros((3,4,2)).tolist()
        items=[dict(points=[[1,0,.5,1],[1,.5,1,0],[0,0,0,0]],chose=marks)]
        out=report_outcomes(items,np.array(["a","a","b"]))
        self.assertEqual(out["first_equal"],[[.5,.125,.375,.25]])
        self.assertEqual(out["over_wait"],[.375])
        self.assertEqual(out["answers"],1)

    def test_commitment_alternatives(self):
        from frontier.commitment import actions,cell
        from frontier.core import KEEP,TO
        a=np.array([8,9,TO+1],np.uint16)
        b=np.array([8,12,KEEP],np.uint16)
        paths=actions(a,b,1)
        self.assertEqual([list(v) for v in paths],
                         [[8,9,TO+1],[8,9,KEEP],[8,12,KEEP],[8,12,TO+1]])
        for other in ([8,12,14],[8,12]):
            self.assertIsNone(actions(a,np.array(other,np.uint16),1)[3])
        with self.assertRaises(ValueError):
            actions(a,np.array([8,9,12],np.uint16),1)
        with self.assertRaises(ValueError):
            actions(a,np.array([7,9,KEEP],np.uint16),1)
        played=np.array([[[1,.5,0,0],[1,0,0,.5]],[[.5,.5,1,np.nan],[1,0,.5,0]]])
        ids=np.array([[[0,1,2,3],[0,1,2,3]],[[4,5,6,-1],[4,5,6,7]]])
        out=cell(played,played[:,:,[0,2,2,1]],ids,np.array(["a","b"]))
        self.assertEqual((out["used"],out["with_x"]),(2,1))
        self.assertEqual(out["primary"]["gross"]["value"],.5)
        self.assertEqual(out["primary"]["declare"]["value"],.625)
        self.assertEqual(out["primary"]["move"]["value"],-.125)
        self.assertEqual(out["both_legal"]["at_b"]["value"],.25)
        self.assertEqual(out["both_legal"]["interaction"]["value"],.5)
        self.assertEqual(out["common"]["a_equal"]["value"],1)
        self.assertEqual(out["common"]["control"]["value"],0)
        played[1,1,1]=np.nan
        self.assertEqual(cell(played,played,ids,np.array(["a","b"]))["omitted"],1)

    def test_pawn_order_transfer(self):
        from frontier.pawn_orders import score,transfer
        # 先の2系列を入れ替えると、他の順から選んだ手だけが外れる。
        p=np.array([[[1,0]]*4,[[0,1]]*4],float)
        result=transfer(p)
        np.testing.assert_array_equal(result["direct"],[1,1])
        np.testing.assert_array_equal(result["other"],[0,0])
        g={"X":{("a",):p[0],("b",):p[1]},"Y":{("c",):p[0]}}
        out=score(g)
        self.assertEqual(out["all"]["boards"],2)
        self.assertEqual(out["all"]["orders"],3)
        self.assertEqual(out["all"]["delta"],[.5]*4)
        self.assertNotIn("other",out["all"])
        self.assertEqual(out["repeated"]["other"]["over_stay"],[-.5]*2)
        p[0,0,0]=np.nan
        with self.assertRaises(ValueError):
            transfer(p)

    def test_pawn_replies(self):
        rows,labels=enumerate_pawns({"wave":dict(V13,crown=13,hold2=23,limit2=0)})
        self.assertEqual(len(rows),1811)
        idx={label:i for i,label in enumerate(labels)}
        self.assertEqual(len(idx),len(rows))
        def cases(key):
            return {p for name,role,p in labels if role==key}
        self.assertEqual(len(cases("switch2")),20)
        self.assertEqual(len(cases("switch4")),445)
        self.assertEqual(len(cases("cut")),438)
        self.assertEqual(cases("cut"),cases("stay"))
        self.assertEqual(cases("forced"),{("e7e5","d8h4"),("e7e6","d8h4")})
        self.assertEqual(len(cases("blocked")),5)
        self.assertEqual(cases("g3cut"),cases("forced"))
        for moves in cases("cut"):
            a,b=[rows[idx["wave",k,moves]] for k in ("cut","stay")]
            self.assertEqual(a[2],b[2])
            self.assertEqual(a[3][0],b[3][0])
            self.assertEqual(a[3][1],TO+1)
            self.assertEqual(b[3][1],KEEP)
        trial=pawn_counts([[1,.5],[0,0],[np.nan,1]])
        self.assertEqual(trial["incomplete"],1)
        self.assertEqual(trial["all_loss"],1)
        self.assertEqual(trial["first"],[.5,.25])

    def test_three_prefixes(self):
        # 乱数を使わない同一のダミー評価で、3枝の起点と権利の違いを検査。
        state,line=sequence(10)
        r=Runner.__new__(Runner)
        r.h=lib.fr_new(3,1,1,34)
        r.b=[]
        lib.fr_research(r.h,90210)
        r.config(sims=3,keep=1,noise_plies=0)
        cfg=dict(V13,crown=10,nocheck=1,limit2=0,hold2=21)
        r.jobs([(rules(**cfg),i,2,1) for i in range(3)],loop=False)
        paths=[line+[TO],line+[KEEP],line+[KEEP]]
        side=state.info()["turn"]
        drop=[-1,-1,side]
        with self.assertRaises(ValueError): r.prefixes([[TO],[],[]],[1]*3,drop)
        r.prefixes(paths,[1]*3,drop)
        arrays=[np.zeros(shape,dtype) for shape,dtype in
                [((3,NPL),np.uint64),((3,NGL),np.float32),((3,MAXL),np.uint16),(3,np.uint16),(3,np.uint8)]]
        val=np.zeros(3,np.float32)
        logit=np.zeros((3,MAXL),np.float32)
        for step in range(6000):
            n=lib.fr_step(r.h,0,ptr(val),ptr(logit),MAXL,*map(ptr,arrays))
            if not n: break
        x=r.results()
        self.assertEqual(len(x),3)
        for i,row in enumerate(x):
            k=int(row[0])
            played=r.line(i)
            self.assertEqual(played[:len(paths[k])].tolist(),paths[k])
            check(cfg,played,row,len(paths[k]),drop[k])

class KomiChange(unittest.TestCase):
    def test_decomposition(self):
        from frontier.komi_flow import split
        a=np.array([1.,0.,.5])
        b=np.array([1.,1.,.5])
        c=np.array([0.,.5,1.])
        d=np.array([0.,.5,1.])
        rate,path=split(a,b,c,d)
        np.testing.assert_allclose(rate,[0,.5,0])
        np.testing.assert_allclose(path,[-1,0,.5])
        self.assertRaises(ValueError,split,b,a,c,d)

    def test_uid_correspondence(self):
        from frontier.komi_flow import align,pairs
        from frontier.measure import C
        x=np.zeros((6,42))
        x[:,C["uid"]]=np.arange(1,7)
        x[:,0]=np.arange(6)%2
        x[:,1]=np.arange(6)//2
        x=x[[3,0,2,4,5,1]]
        a,b=align(x,[[]]*6,2,0,1)
        self.assertEqual(a.tolist(),[1,2,3])
        self.assertEqual(b.tolist(),[5,0,4])
        x[4,1]=1
        self.assertRaises(ValueError,align,x,[[]]*6,2,0,1)
        variants=dict(a=dict(komi=2.5),b=dict(komi=2.),c=dict(komi=3.5,komi_to=1))
        self.assertEqual(pairs(variants),[((2.,1,"b"),(2.5,0,"a"))])

class Openings(unittest.TestCase):
    def test_prefix(self):
        from frontier.repertoire import fragment,diversity
        from frontier.core import TO,KEEP,PASS
        a=[1,TO+1,2,KEEP,3,PASS]
        self.assertEqual(fragment(a,1),(1,TO+1))
        self.assertEqual(fragment(a,2),tuple(a[:4]))
        self.assertEqual(fragment(a,3),tuple(a[:5]))
        self.assertEqual(fragment(a,0),tuple(a))
        self.assertEqual(fragment(a,9),tuple(a))
        r=diversity([(a,1),(a,None),([1,KEEP],0)],1)
        self.assertEqual(r["distinct"],2)
        self.assertEqual(r["score"],1)
        self.assertEqual(r["cut"],1)
        self.assertAlmostEqual(r["identical"],1/3)

    def test_paired_models(self):
        from frontier.repertoire import analyze
        jobs=[dict(i=i,key="wave",depth=5,start=2,src=g) for i in range(4) for g in ("0-0","1-1")]
        r=analyze(jobs,dict(a50=[1,0]*4,b52=[1,.5]*3+[1,None]))["wave"]["reversi"]["5"]
        self.assertEqual(r["missing"],1)
        self.assertEqual(r["missingGames"],1)
        self.assertEqual(r["difference"]["value"],.75)
        self.assertEqual(r["interaction"]["value"],.5)
        self.assertTrue(r["priority"])

class Outlook(unittest.TestCase):
    def test_diagnose(self):
        from frontier.outlook import diagnose
        r=diagnose([.48,.48,.48,None],[.52,.5,.49,.2],[.01,.01,.01,.03],.5)
        self.assertEqual(r["n"],3)
        self.assertAlmostEqual(r["error"]["bias"],.07/3)
        self.assertAlmostEqual(r["match"],2/3)
        self.assertAlmostEqual(r["rms_se"],.01)
        self.assertNotIn("r",r)
        self.assertEqual(diagnose([None],[.34]),{"n":0})
        self.assertRaises(ValueError,diagnose,[.52],[.5,.5])

    def test_gate_with_missing_results(self):
        from frontier.outlook import measured,contrast
        x=np.zeros((300,6))
        x[:,1]=x[:,5]=np.arange(300)%3
        x[:10,4]=9
        x[:,3]=0
        near=measured(x)
        self.assertLess(near["excess"],0)
        self.assertGreater(near["conservative"],0)
        self.assertEqual(near["cut"],10)
        x[:,4]=0
        exact=measured(x)
        both={"a":{"x":exact,"y":near},"b":{"x":exact,"y":exact}}
        self.assertEqual(contrast(both,["x","y"])["point"],["x"])

class RevisitRights(unittest.TestCase):
    def test_monotone(self):
        from frontier.rights import merge,shape
        a=np.full((3,10),-1)
        a[0,:3]=[0,1,1]
        z=merge(a,np.array([0,1,-1]))
        self.assertEqual(z[0,[0,3,6]].tolist(),[0]*3)
        self.assertEqual(z[1,6:9].tolist(),[1]*3)
        self.assertEqual(shape(z)["full"]["bounds"],[[1,2],[1,3],[1,3]])
        a[2,3]=1
        self.assertRaises(ValueError,merge,a,[0,1,0])
        a[2,8]=0
        self.assertRaises(ValueError,merge,a,[0,1,1])
        a[2,6]=1
        self.assertRaises(ValueError,merge,a,[0,1,0])

    def test_repeat_history(self):
        from frontier.entry_study import unique,decision
        rows=[(0,0,"A",[1,2]),(0,1,"B",[1,2]),(1,0,"C",[1,2,4])]
        seen=set()
        keep,counts=unique(rows,seen)
        self.assertEqual(keep,[rows[0],rows[2]])
        self.assertEqual(counts,dict(total=3,repeatEarlier=0,repeatHere=1,retained=2))
        self.assertEqual(unique(rows,seen)[1]["repeatEarlier"],3)
        a=np.ones((200,10),int)
        a[0,1]=-1
        self.assertTrue(decision(a)["passes"])
        self.assertFalse(decision(a[:199])["passes"])

class Shore(unittest.TestCase):
    def test_early_finish(self):
        from frontier.shore import scan,C,describe
        # 対局から抜いた22手目。盤が埋まるより先に白が勝てる。
        seq=[32833,32888,32960,32953,32951,32903,32898,32999,33103,33142,33134,
             33135,33030,33086,33133,33087,33141,33102,32775,32823,33110,33097,49156]
        a=scan(seq)
        self.assertEqual(len(a),22*4)
        b=a[a[:,C["threshold"]]==5]
        self.assertEqual(b[-1,C["wins"]],1)
        self.assertEqual(b[-1,C["empty"]],44)
        self.assertEqual(b[-1,C["actual"]],1)
        u=describe(np.column_stack((b,np.zeros(len(b),int))),1)
        self.assertEqual((u["opportunities"],u["firstBlack"],u["avoid"]),(1,0,1))
        self.assertTrue((a[-2:,C["wins"]]==0).all())
        self.assertRaises(ValueError,scan,seq[:1]*2)

class FirstChance(unittest.TestCase):
    def test_first_not_same_as_win(self):
        from frontier.early import forced
        # 黒2通り、白は各2通り。白はどちらの黒手に対しても4手目までに先に切れる。
        parent=np.array([-1,-1,0,0,1,1,2,3,4,5,6,7,8,9])
        levels=[np.arange(2),np.arange(2,6),np.arange(6,10),np.arange(10,14)]
        ready=np.zeros(len(parent),bool)
        ready[[3,10,11,12,13]]=True
        mate=np.zeros(len(parent),bool)
        mate[3]=True
        self.assertTrue(forced(parent,levels,ready,ready,0)[0])
        self.assertFalse(forced(parent,levels,ready,ready,1)[0])
        self.assertFalse(forced(parent,levels,ready,mate,0)[0])
        ready[1]=True
        self.assertTrue(forced(parent,levels,ready,ready,1)[0])
        self.assertFalse(forced(parent,levels,ready,mate,1)[0])

    def test_thresholds(self):
        from frontier.early import calculate,stats
        x=calculate(False)
        a=stats(x,3,1)
        self.assertEqual([r["lines"] for r in a["byDepth"]],[24,432,11424,282064])
        self.assertEqual([r["offers"] for r in a["byDepth"]],[0,348,0,264281])
        self.assertEqual(a["byDepth"][-1]["firstForcesMate"],6)
        self.assertEqual(a["beforeFourth"],222)
        self.assertTrue(a["ownership"]["W"]["canForceFirst"])
        self.assertFalse(a["ownership"]["W"]["canForceMateAtFirst"])
        self.assertTrue(stats(x,2,3)["ownership"]["B"]["canForceFirst"])

class FourthTurn(unittest.TestCase):
    def test_mix_and_unfinished(self):
        from frontier.fourth import metrics
        rows=[{"3":dict(white=[[0,1],[1,.5]],missing=[[False,False],[False,True]])},
              {"3":dict(white=[[1,0],[.5,0]],missing=[[False,False],[False,False]])}]
        one=metrics(rows,3,[1,0])
        self.assertEqual(one["value"],1)
        self.assertEqual(one["bounds"],[0,.5])
        both=metrics(rows,3,[1,1])
        self.assertEqual(both["hold"],.375)
        self.assertEqual(both["use"],.5)
        self.assertEqual(both["value"],.125)
        self.assertEqual(both["bounds"],[-.375,-.125])
        self.assertRaises(ValueError,metrics,rows,3,[0,0])

    def test_actor_was_white(self):
        from frontier.fourth_net import summarize,C
        x=np.zeros((8,max(C.values())+1))
        x[:,C["result"]]=[-1,1,0,-1, 1,0,1,1]
        x[6,C["reason"]]=9
        a=summarize(x,[1,0])
        self.assertEqual(a["complete"],1)
        self.assertEqual(a["fire"],1)
        self.assertEqual(a["points"],[1,0,.5,1])
        self.assertEqual(a["contrasts"]["now"]["value"],1.)
        self.assertEqual(a["contrasts"]["now"]["bounds"],[.25,.25])
        self.assertEqual(a["contrasts"]["later"]["bounds"],[-.5,0])

class ShortDesign(unittest.TestCase):
    def test_variants(self):
        from frontier.design import adjacent,deuce,plain,academy
        from frontier.core import rules
        for n,fn in [(12,adjacent),(48,deuce),(48,plain)]:
            specs=fn()
            self.assertEqual(len(specs),n)
            self.assertEqual(len({rules(**s).tobytes() for s in specs.values()}),n)
        p=plain()
        self.assertEqual(p["k3a3"],deuce()["h3a3"])
        for k in range(2,22):
            self.assertEqual((p[f"a{k}"]["hold1"],p[f"a{k}"]["hold2"],p[f"a{k}"]["crown"]),(k,3,1))
        rows=academy()
        self.assertEqual(len(rows),192)
        self.assertEqual(rows,academy())
        self.assertEqual(rows["plain-a3"],p["a3"])

class Precision(unittest.TestCase):
    def test_unknown_opposite_ends(self):
        from frontier.precision import ends
        a=[0.,0.,1.,1.]
        b=[0.,1.,1.,1.]
        r=ends([(1,a,b),(-1,a,b)])
        self.assertEqual((r["worst"],r["best"]),(-.25,.25))
        self.assertTrue(r["lo"]<r["worst"]<r["hi"])
        self.assertAlmostEqual(.25+np.sqrt(.25*np.log(20)),r["bounded_hi"])
        with self.assertRaises(ValueError):
            ends([(1,b,a)])

    def block(self,n):
        x=np.zeros((3*n,26))
        x[:,1]=np.arange(len(x))%3
        x[:,2]=(np.arange(len(x))//3)%2
        x[:,3]=2*x[:,2]-1
        x[:,4]=8
        x[:,5]=x[:,1]
        x[:,25]=np.arange(1,len(x)+1)
        return x

    def test_fixed_seats(self):
        from frontier.precision import contrast
        a=self.block(100)
        r=contrast({"a":a})
        for e in r["first"]:
            self.assertEqual((e["worst"],e["best"],e["lo"],e["hi"]),(.5,.5,.5,.5))
        self.assertTrue(r["check"]["normal"]["passed"])
        self.assertFalse(r["check"]["bounded"]["passed"])
        # 1つの組だけ、2開始で打切り。群が多い方を優先しないこと。
        b=self.block(10)
        b[[0,4],4]=9
        b[[0,4],3]=np.nan
        r=contrast({"a":a,"b":b})
        self.assertEqual(r["cut"],[1,1,0])
        self.assertAlmostEqual(r["diff"][0]["best"],.1)
        self.assertAlmostEqual(r["diff"][0]["worst"],0)
        self.assertAlmostEqual(r["final"][0]["worst"],1/3-1/60)
        self.assertAlmostEqual(r["final"][2]["best"],1/3+2/60)
        self.assertFalse(r["check"]["extreme"]["passed"])
        with self.assertRaises(ValueError):
            contrast({"a":a[1:]})

    def test_missing_cell_seed(self):
        from frontier.precision import validate
        x={"a":self.block(4),"b":self.block(4)}
        cfg={g:dict(settings={},blocks=[(n,4)]) for n,g in enumerate(x,11)}
        validate(cfg,x,1,4)
        with self.assertRaises(ValueError):
            validate(cfg,x,1,8)
        cfg["a"]["blocks"]=[(12+0x1234567,4)]
        with self.assertRaises(ValueError):
            validate(cfg,x,1,4)
        cfg["a"]["blocks"]=[(11,4)]
        x["a"][1,1]=2
        with self.assertRaises(ValueError):
            validate(cfg,x,1,4)


class Equivalent(unittest.TestCase):
    def test_alias(self):
        from frontier.equivalent import effective,classes,divergence
        a=design.deuce()["k3h3"]
        b=dict(a,crown=1,nocheck=1)
        c=dict(a,hold1=2,hold2=2,safe=8)
        self.assertEqual(effective(a,0),effective(b,0))
        self.assertNotEqual(effective(a,1),effective(b,1))
        self.assertEqual(effective(a,2),effective(c,2))
        self.assertNotEqual(effective(a,2),effective(dict(c,heirs=1),2))
        self.assertEqual(classes(dict(a=a,b=b,c=c),0),[["a","b"],["c"]])
        self.assertEqual(divergence([np.array([3,KEEP,7,TO+1,3,TO+2,i],np.uint16).tobytes()
                                     for i in (7,8)]),(2,3))

    def test_common_effect(self):
        from frontier.equivalent import ranges,impact
        rows=np.zeros((2,4,3,2))
        rows[:,1:3,:,0]=1
        rows[0,3,0,0]=1
        rows[1,3,1,1]=1
        means,low,high,center=impact(rows)
        self.assertEqual(ranges(low,high),[0,.25])
        self.assertAlmostEqual(means[1,1],2/3)
        self.assertAlmostEqual(center[0],.625)
        self.assertAlmostEqual(center[1],.5625)


class Intro(unittest.TestCase):
    def test_both_finishes(self):
        from frontier.intro import scan,MATE,DISC,WIN,group_stats,run_one
        spec=design.deuce()["k3h3"]
        prefix=[32851,32866,32905,32941,32926,32988,33013,32977,32996,32780,TO+2]
        r=scan(spec,prefix,33061,33050,True)
        self.assertEqual((r["moves"],r["replies"],r["mate"],r["disc"],r["force"]),(15,6,0,0,3))
        self.assertEqual((r["played"],r["save"],r["actual"]),(WIN,0,WIN|MATE))
        self.assertEqual({a[1] for a in r["answers"]},{WIN|MATE,WIN|DISC})
        a=run_one((spec,dict(prefix=prefix,reply=[33061,33050],owner=1,reason=2,score=1,after=5)))
        self.assertEqual(group_stats([a])["mixed_only"],1)
        with self.assertRaises(ValueError):
            scan(dict(spec,hold2=5),prefix)
        with self.assertRaises(ValueError):
            scan(spec,prefix,4)
        with self.assertRaises(ValueError):
            scan(spec,prefix[:-1])

    def test_no_early_chess(self):
        from frontier.intro import scan
        spec=design.deuce()["k3h3"]
        prefix=[32851,32866,32905,32941,32926,32988,33013,32977,32996,32780,TO+2]
        r=scan(dict(spec,crown=13),prefix)
        self.assertEqual((r["mate"],r["force"]),(0,r["disc"]))


class NetworkContest(unittest.TestCase):
    def test_unspent_threat(self):
        from frontier.reserve import C,masks
        rows=np.zeros((5,len(C)),int)
        rows[:,[C[k] for k in ("floor","pure","answers","mate","safe","least")]]=[
            [-2,-2,2,1,1,4],[-2,0,2,1,1,4],[-2,-2,2,2,0,65],[-2,1,2,1,1,0],[0,0,2,1,1,4]]
        r=masks(rows)
        self.assertEqual(list(np.flatnonzero(r["double"])),[0,1])
        self.assertEqual(list(np.flatnonzero(r["strict"])),[0])
        self.assertEqual(list(np.flatnonzero(r["all_mate"])),[2])
        self.assertEqual(list(np.flatnonzero(r["draw_only"])),[4])
        rows[0,C["safe"]]=2
        with self.assertRaises(ValueError):
            masks(rows)

    def test_each_player_once(self):
        from frontier.entitlement import summary,K,C,PERIODS
        x=np.zeros((2,len(C)))
        a=np.zeros((2,2,len(K)),int)
        p=np.zeros((2,2,2,3,3,len(PERIODS)),int)
        x[:,[C["who1"],C["who2"],C["len1"],C["len2"],C["phases"],C["plies"],C["result"]]]=[
            [1,-1,5,3,3,28,-1],[-1,0,6,5,2,11,1]]
        a[:,:,K["user"]]=[[1,-1],[-1,0]]
        a[:,:,K["who"]]=[[1,-1],[1,0]]
        a[:,:,K["first"]]=[[1,3],[1,0]]
        a[:,:,K["switched"]]=[[5,3],[6,0]]
        p[:,0,0,0,1,:2]=1
        p[0,0,0,0,1,2:4]=1
        p[0,1,1,0,0,:4]=1
        p[1,0,1,0,1,:4]=1
        p[1,1,0,0,0,0]=1
        r=summary(x,a,p)
        self.assertEqual(r["seats"][0]["optional"],2)
        self.assertEqual(r["seats"][0]["offered"],1)
        self.assertEqual(r["seats"][1]["chose"],2)
        self.assertEqual(r["seats"][0]["no_return"],1)
        self.assertEqual(r["after"][0]["wdls"],[0,0,2])
        self.assertEqual(r["after"][0]["windows"],[[0,0,0],[1,1,0],[1,1,1]])
        a[0,1,K["user"]]=1
        with self.assertRaises(ValueError):
            summary(x,a,p)

    def test_two_sided_web_game(self):
        from frontier.web_pressure import panel, trace
        from frontier.core import rules, PASS
        from frontier.arena import V13
        start=dict(start=1,turns=[[PASS,None]])
        row=dict(start=1,seat=0,ply=2,score=0,reason="goScore",end="go",i=6,line=[[PASS,None]])
        spec=rules(**V13)
        a=trace(spec,row,start)
        b=trace(spec,dict(row,seat=1,score=1),start)
        stats=panel([a,b])
        self.assertEqual(stats["a50"]["mean"],.5)
        self.assertEqual(stats["first"]["mean"],0)
        with self.assertRaises(ValueError):
            trace(spec,dict(row,seat=1),start)
        with self.assertRaises(ValueError):
            trace(spec,dict(row,line=[[PASS,2]]),start)
        with self.assertRaises(ValueError):
            panel([a,a])

    def test_timed_render_overlap(self):
        from frontier.coexist import status, shared_render_until
        import datetime, tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"until"
            end="2026-12-20T08:00:00+00:00"
            stamp=datetime.datetime.fromisoformat(end).timestamp()
            self.assertEqual(shared_render_until(end,path,stamp-60),0)
            path.write_text("2026-12-20T09:00:00+00:00",encoding="utf-8")
            self.assertEqual(shared_render_until(end,path,stamp-60),stamp)
            self.assertEqual(shared_render_until(None,path,stamp-60),0)
            self.assertEqual(shared_render_until(end,path,stamp),0)
            self.assertEqual(shared_render_until(end,path,stamp-20000),0)
        g=dict(free=8000,render=[11],temp=70,shared_render=True)
        self.assertEqual(status(g,{11},False),"")
        self.assertEqual(status(g,{11},True),"")
        self.assertEqual(status(g,{11,12},True),"other-compute")
        self.assertEqual(status(dict(g,shared_render=False),{11},True),"render-pause")
        self.assertEqual(status(dict(g,temp=84),{11},True),"heat")
        self.assertEqual(status(dict(g,ram=3000),{11},True),"host-memory")
        self.assertEqual(status(dict(g,free=3100),{11},False),"")
        self.assertEqual(status(dict(g,free=3000),{11},False),"memory")
        self.assertEqual(status(dict(g,free=2250),{11},True),"")
        self.assertEqual(status(dict(g,free=2047),{11},True),"render-pause")
        self.assertEqual(status(dict(g,free=1279),{11},True),"memory")
        self.assertEqual(status(dict(g,free=1400,temp=84),{11},True),"heat")
        self.assertEqual(status(dict(g,free=3000,temp=82),{11},True),"render-pause")
        self.assertEqual(status(dict(g,free=2250,render=[]),set(),True),"memory")
        self.assertEqual(status(dict(g,free=2250,temp=84),{11},True),"heat")

    def test_windows_room_before_cuda(self):
        from frontier.coexist import status,host_room
        g=dict(free=10000,temp=48,ram=11264,commit_free=16384)
        self.assertEqual(status(g,set(),False),"")
        for key,limit in [("ram",5120),("commit_free",8192)]:
            self.assertEqual(status(dict(g,**{key:limit}),set(),False),"host-memory")
            self.assertEqual(status(dict(g,**{key:limit}),set(),True),"")
            self.assertEqual(status(dict(g,**{key:limit-1}),set(),True),"host-memory")
        if sys.platform=="win32":
            self.assertGreater(host_room()["ram"],0)
            self.assertGreater(host_room()["commit_free"],0)

    @unittest.skipUnless(sys.platform=="win32","Windowsの監督プロセス用")
    def test_worker_failure_notice(self):
        import mmap,os,subprocess,uuid
        key="Local\\FD2ZP-fault-test-"+uuid.uuid4().hex
        with mmap.mmap(-1,1,tagname=key) as notice:
            p=subprocess.run([sys.executable,"-B","-c","from frontier.core import guard; guard(int,'invalid')"],
                             cwd=Path(__file__).resolve().parents[1],env=dict(os.environ,FRONTIER_ERROR=key),
                             timeout=60,capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW)
            self.assertEqual(p.returncode,1)
            self.assertIn(b"ValueError",p.stderr)
            self.assertEqual(notice[0],1)

    def test_gpu_standby_requires_repeated_evidence(self):
        from frontier.gpu_idle import Standby
        from frontier.coexist import status
        w=Standby()
        def at(t,usage=300,clock=2048):
            return w.observe(t,{67:(usage*1048576,{"gpu":clock})})
        for t in range(0,90,9):self.assertEqual(at(t),[])
        self.assertEqual(at(90),[67])
        self.assertEqual(at(91,clock=2049),[])
        for t in range(92,190):at(t)
        self.assertEqual(at(190),[67])
        self.assertEqual(at(191,usage=301),[])
        for t in range(192,290):at(t)
        self.assertEqual(at(290),[67])
        self.assertEqual(at(309),[])
        self.assertEqual(w.observe(310,{}),[])
        self.assertEqual(at(311),[])
        for t in range(312,430):self.assertEqual(at(t,9000),[])
        g=dict(standby=[67],render=[20],temp=55,free=8000)
        self.assertEqual(status(g,{67},False),"")
        self.assertEqual(status(g,{67,20},True),"render-pause")
        self.assertEqual(status(g,{67,91},True),"other-compute")
        self.assertEqual(status(dict(g,free=6100),{67},True),"memory")
        self.assertEqual(status(dict(g,free=6900),{67},False),"memory")
        self.assertEqual(status(dict(g,temp=84),{67},True),"heat")
        self.assertEqual(status(dict(g,standby=[]),{67},True),"other-compute")

    def test_white_seal(self):
        from frontier.fortress import review
        p=review([309237645312,6994121636995661824,2165953248618348544,1<<56])
        self.assertEqual(len(p["removed"]),11)
        self.assertEqual(p["choices"],25)
        self.assertEqual(len(p["defense"]),5)
        self.assertNotIn(PASS,p["path"])
        self.assertEqual(p["ceiling"],1)
        for tag in ("k1h3","k3h3","k13h23","k5h0"):
            self.assertFalse(p["tests"][tag]["first"])
        for tag in ("k1h0","k2h0","k3h0","k4h0"):
            self.assertEqual(len(p["tests"][tag]["first"]),25)

    def test_race(self):
        from frontier.race import earliest, inspect, F, flags
        from frontier.design import deuce
        k=deuce()["k3h3"]
        self.assertEqual(earliest(k),2)
        self.assertEqual(earliest(dict(k,hold1=7)),7)
        _,x=inspect(k,[])
        self.assertEqual(len(x),24)
        self.assertTrue(np.all(x[:,F["replies"]]==18))
        self.assertEqual(x[:,F["offers"]].sum(),348)
        v=flags(x,int(x[0,0]))
        self.assertTrue(v["always"])
        self.assertFalse(v["can_answer"])
        self.assertEqual(v["sites"],0)
        self.assertTrue(flags(x[:0],0)["did_not_reach"])
        with self.assertRaises(ValueError):flags(x,0)
        with self.assertRaises(ValueError):inspect(dict(k,heirs=1),[])
        with self.assertRaises(ValueError):inspect(dict(k,hold1=3),[])
        _,b=inspect(deuce()["k1h3"],[])
        self.assertEqual(len(b),1)
        self.assertEqual(int(b[0,F["offers"]]),24)
        self.assertTrue(flags(b,0)["allowed"])

    def test_race_pairs(self):
        from frontier.race_play import analyze, NAMES
        s=np.full((5,2,6),.5)
        d=np.zeros((5,2,4,2))
        s[:,:,NAMES.index("S")]=1
        s[0,0,NAMES.index("W")]=np.nan
        groups=list("aabbc")
        a=analyze(s,d,groups)
        self.assertEqual((a["games"],a["cut"],a["complete"]),(60,1,4))
        self.assertEqual(a["paired"]["S-L"]["clusters"],3)
        self.assertTrue(a["paired"]["S-O"]["priority"])
        self.assertFalse(a["paired"]["U-W"]["priority"])
        self.assertEqual(a["paired"]["S-D"]["high"],.5)
        self.assertAlmostEqual(a["paired"]["U-W"]["low"],-.05)
        self.assertAlmostEqual(a["paired"]["U-W"]["high"],.05)
        with self.assertRaises(ValueError):analyze(s,d[1:],groups)

    def test_go_origin(self):
        from frontier.go_origin import analyze, transplant, ORDER, plain
        ru=rules(**V13)
        a=tuple(0x8000|(k<<6)|p for p,k in zip([0,7,56,63,1],[1,1,2,2,5]))
        b=tuple(0x8000|(k<<6)|p for p,k in zip([27,28,35,36,34],[2,0,1,2,2]))
        self.assertTrue(plain(a))
        self.assertFalse(plain(b+(TO,)))
        self.assertEqual(transplant(ru,a,a),a)
        self.assertEqual(transplant(ru,a,b),tuple((u&63)|(v&~63) for u,v in zip(a,b)))
        self.assertIsNone(transplant(ru,a,(b[0],)*5))
        sample=[dict(i=i,source=k) for i in range(4) for k in ORDER]
        result=np.tile(np.array([[1,1],[0,0],[1,1],[0,0]],float),(4,1))
        r=analyze(sample,result)
        self.assertEqual(r["location"]["mean"]["value"],1.)
        self.assertEqual(r["kind"]["mean"]["value"],0.)
        result[2,0]=np.nan
        r=analyze(sample,result)
        self.assertEqual(r["subset"]["missing"],1)
        self.assertEqual(r["primary"]["missing"],0)
        with self.assertRaises(ValueError):analyze(sample[:-1],result[:-1])

    def test_opposite_defenses(self):
        from frontier.safe_replies import estimates,expand
        r=dict(safe=[[6],[3]],branches=dict(S=[1],R=[1,6]))
        v=expand([r])[0]
        self.assertEqual(v["old"],1)
        self.assertEqual(v["branches"],{"0":[1,3],"1":[1,6]})
        result=estimates([[.5,1],[1,0]],1)
        self.assertEqual(result["R"].tolist(),[1,0])
        self.assertEqual(result["uniform"].tolist(),[.75,.5])
        self.assertEqual(result["transfer"].tolist(),[1,1])
        self.assertEqual(result["oracle"].tolist(),[.5,0])
        with self.assertRaises(ValueError):
            estimates([[0,1],[1,2]],1)
        with self.assertRaises(ValueError):
            expand([dict(r,safe=[[3]])])


class ReplyWindow(unittest.TestCase):
    def test_separate_rules(self):
        from frontier.core import WINDOW,rules,rules_dict
        from frontier.design import window,windows
        from frontier.window_build import source,encode,decode
        self.assertEqual(len(windows()),24)
        self.assertIn(b"mayReplyNow",source()["rules.hpp"])
        for label in "rjau":
            spec=window()[label]
            compact=encode(spec)
            self.assertEqual(decode(compact),spec)
            with self.assertRaises(ValueError):rules(**compact)
            if WINDOW:
                self.assertEqual(rules_dict(rules(**spec)),spec)
            else:
                with self.assertRaises(ValueError):rules(**spec)
        for key,v in (("spark",2),("again",1),("counter",5),("limit2",35),("crown",0)):
            with self.assertRaises(ValueError):encode(dict(spec,**{key:v}))
        with self.assertRaises(ValueError):decode(dict(response=3))


class PieceCount(unittest.TestCase):
    def test_experimental_engine(self):
        from frontier.core import EVEN,rules,rules_dict
        from frontier.design import even
        from frontier.edition import edition,game_rules
        from frontier.even_build import source,encode,decode
        self.assertEqual(len(even()),18)
        self.assertIn(b"evenNow",source()["rules.hpp"])
        self.assertIn(b"earlyPossible",source()["observer.hpp"])
        for name,spec in even().items():
            if "even_from" not in spec:continue
            restored=decode(encode(spec))
            self.assertEqual(restored["even_from"],spec["even_from"])
            self.assertEqual(restored["count_test"],spec.get("count_test",0))
            if EVEN:
                self.assertTrue(np.array_equal(rules(**spec),rules(**rules_dict(rules(**spec)))))
            else:
                with self.assertRaises(ValueError):rules(**spec)
        spec=game_rules(edition("frontier-study-e3"))
        self.assertEqual(encode(spec),encode(even()["even3"]))
        for key,v in (("even_from",0),("count_test",5),("counter",3),("spark",2),("again",1)):
            with self.assertRaises(ValueError):encode(dict(spec,**{key:v}))

    def test_sites(self):
        from frontier.backstep import analyze
        x=np.array([[0x8004,123,-1,0],[0x8044,-1,-1,0],[0x8046,456,456,0],
                    [0x8003,-1,-1,-1],[0x8007,-1,-1,2]])
        y=analyze(x)
        self.assertEqual([y[i] for i in ("sites","old_sites","saved_sites","saved","mixed")],
                         [4,2,2,2,1])


class Confrontation(unittest.TestCase):
    def test_parity(self):
        from frontier.parity import assess
        x=np.zeros((20,2,8,29))
        x[1::2,:,:,3]=1
        x[::2,:,:,3]=-1
        x[:,:,:,7]=2
        x[:,:,:,9]=np.arange(2,22)[:,None,None]
        a=assess(x)
        self.assertEqual(a['difference']['value'],1)
        self.assertEqual(a['interior']['value'],1)
        self.assertEqual(a['on_threshold'],[16]*20)
        x[0,0,0,4]=9
        with self.assertRaises(ValueError):assess(x)

    def test_whose_turn(self):
        from frontier.trial import TABLE, split_table, result
        rows=np.zeros((24,26))
        rows[:,1]=np.repeat(range(3),8)
        rows[:,2]=np.tile([0,1],12)
        rows[:,4]=1
        rows[:,5]=rows[:,1]
        d={k:rows.copy() for k in TABLE}
        d['0-1'][:,3]=rows[:,2]*2-1
        t=split_table(d,0)
        self.assertTrue(np.all(t[0][1]==1))
        self.assertTrue(np.all(t[1][0]==0))
        self.assertEqual(t[0][0].shape,(8,2))
        z=result(d)
        self.assertEqual(z['charts'][0]['n'][1],[4,8,4,4])
        self.assertEqual(z['charts'][0]['restricted'],.5)
        self.assertEqual(z['span'],0)
        self.assertTrue(z['primary']['check']['extreme']['passed'])
        d['2-3'][0,2]=1
        with self.assertRaises(ValueError):
            split_table(d,0)

    def test_held_out(self):
        from frontier.trial import table
        eye=np.eye(2)
        s=lambda v:np.full((4,2),v)
        z=[[s(eye[i,j]) for j in range(2)] for i in range(2)]
        x=table(z)
        self.assertAlmostEqual(x['restricted'],.5)
        self.assertTrue(np.allclose(x['holdout']['row'],[.5,.5]))
        self.assertTrue(np.allclose(x['holdout']['raw'],[.5,.5]))
        z[1][1][2:]=[0,1]  # 検査分だけ打切り
        y=table(z)
        self.assertTrue(np.allclose(y['holdout']['row'],[.5,.5]))
        self.assertEqual(y['holdout']['raw'],[0,.5])
        self.assertLess(y['cut_bounds'][0],y['cut_bounds'][1])

    def test_draw_and_cut(self):
        from frontier.bridge import cell,choose
        rows=np.zeros((24,6))
        rows[:,1]=np.repeat(range(3),8)
        rows[:,2]=np.tile([0,1],12)
        rows[:,4]=1
        rows[:,5]=rows[:,1]
        rows[0,4]=9
        a,b=cell(rows)
        self.assertEqual(list(a[0]),[.4375,.5625,.875,0,0])
        self.assertEqual(list(a[1]),[.5,.5,0,1,0])
        self.assertAlmostEqual(b[0,0],.00390625)
        r=dict(max_risk=.02,pooled={'worst':.01},point=False,floor=.1,never=.02)
        d={'x':r,'y':dict(r,max_risk=.03,floor=.2),'z':dict(r,max_risk=.031,floor=.8)}
        self.assertEqual(choose(d)['name'],'y')
        d['x']=dict(r,point=True)
        self.assertEqual(choose(d)['name'],'x')
        self.assertTrue(choose(d)['point'])

    def test_three_competitions(self):
        from frontier.bridge import nominate
        from frontier.core import EVEN
        from frontier.design import even,windows,crossing
        if not EVEN:return
        r=dict(max_risk=.01,pooled={'worst':.02},point=False,floor=.1,never=.02)
        source={tag:(opts,{k:r for k in opts},None) for tag,opts in
                [('shortlist',crossing()),('windows',windows()),('even',even())]}
        opts,entry=nominate(source)
        self.assertEqual(len(opts),8)
        self.assertIn('even3',entry)
        self.assertEqual(sum(v['why']=='joker' for v in entry.values()),1)
        self.assertEqual(sum('counter' in v for v in opts.values()),1)
        self.assertEqual(sum('even_from' in v for v in opts.values()),2)


class DeclareCues(unittest.TestCase):
    def test_scores_and_lack_of_cases(self):
        from frontier.cues import summary
        def row(game,move,correct,check):
            return dict(sample='s',game=game,token=move,cut=correct,check=check,
                        replies=2,mate=False)
        data=[row(1,3,True,True),row(1,3,True,True),row(1,6,False,False),row(3,6,False,True)]
        s=summary(data)
        self.assertEqual((s["games"],s["turns"],s["rows"]),(2,3,4))
        self.assertEqual(s["check"]["mean"],.75)
        self.assertEqual(s["check"]["byGame"],.5)
        self.assertIsNone(summary([])["one"]["mean"])
        self.assertIsNone(summary(data[:2])["one"]["balanced"])
        self.assertEqual(summary(data[:3])["mate"]["balanced"],.5)

    def test_proofs_replay_without_local_matches(self):
        from frontier.kind_pair import build,swap
        from frontier.cues import signs
        from frontier.design import window
        ru=rules(**window()['wave'])
        paired=build()
        self.assertEqual(len(paired),3)
        for q in paired:
            p=swap(q["origin"],q["first"])
            v=swap(p,q["second"])
            for line,call in [(p,q["change"]),(v,not q["change"])]:
                check,n,w,b=signs(ru,line+[q["move"]])
                self.assertEqual(bool(check),call)
                self.assertEqual(n==1,call)
                self.assertNotEqual(w,b)
        with self.assertRaises(ValueError):
            signs(ru,[KEEP])
        with self.assertRaises(ValueError):
            swap([32768,32768+64],(0,1))


class Cup(unittest.TestCase):
    def test_after_review(self):
        from frontier.cup_review import steps
        from frontier.cup import RUNS
        for tag,(_,groups,n,_,_) in RUNS.items():
            trial=tag.startswith("trial")
            scope=list(steps(tag,3,"example" if trial else None))
            tools=[v[0] for v in scope]
            self.assertEqual(scope[0],["frontier.cup","--audit",tag])
            self.assertNotIn("frontier.arena",tools)
            self.assertEqual("frontier.access" in tools,trial)
            self.assertEqual("frontier.trump" in tools,trial)
            self.assertEqual("frontier.agency" in tools,trial or tag=="bridge")
            if trial:
                self.assertLess(tools.index("frontier.force"),tools.index("frontier.trump"))
                self.assertLess(tools.index("frontier.force"),tools.index("frontier.glance"))
                self.assertLess(tools.index("frontier.trump"),tools.index("frontier.cues"))
            self.assertEqual(scope[tools.index("frontier.precision")][1:4],[tag,str(n),",".join(groups)])
        with self.assertRaises(ValueError):
            list(steps("trial64",2))

    def test_replay_cold(self):
        from frontier.cold import normalize
        raw={'tactics':dict(reader=[[1]],a50=[[3]])}
        saved=normalize(raw)
        self.assertEqual(saved,{'tactics':dict(reader=[[1]],web=[[3]])})
        self.assertIn('a50',raw['tactics'])
        self.assertEqual(normalize(saved),saved)
        self.assertEqual(normalize({'tactics':{}}),{'tactics':{}})
        with self.assertRaises(ValueError):
            normalize(dict(tactics=dict(reader=[],a50=[],web=[])))

    def test_slots_and_protocol(self):
        from frontier.cup import RUNS,blocks,setup
        expected=[(6,16,240),(4,24,120),(4,18,120),(6,8,200),
                  (10,1,800),(10,1,400),(10,1,400)]
        self.assertEqual(len(RUNS),len(expected))
        seen=set()
        games=0
        for tag,(files,k,n) in zip(RUNS,expected):
            args=setup(tag)
            b=list(blocks(tag))
            self.assertEqual(len(b),files)
            count=sum(size for _,(size,_) in b)
            self.assertEqual(count,n*len(RUNS[tag][1]))
            games+=count*3*k
            for _,(size,seed) in b:
                self.assertEqual(size%2,0)
                self.assertNotIn(seed%0x1234567,seen)
                seen.add(seed%0x1234567)
            if tag.startswith('trial'):
                self.assertEqual(args[3],'data/arena/frozen.json')
                self.assertIn('--full-reads',args)
                self.assertNotIn('--judge',args)
                self.assertNotIn('--pro',args)
                self.assertEqual(args[args.index('--sims')+1],tag[5:])
            elif tag!='bridge':
                self.assertEqual(args[-8:],'--judge 12000 8 8 --pro 4000 7 3'.split())
        self.assertEqual(games,130080)

    def test_assignments(self):
        from frontier.cup import assignments
        a=np.zeros((2*3*4,26))
        a[:,25]=np.arange(1,len(a)+1)
        a[:,:3]=[(i,m,s) for s in range(2) for m in range(3) for i in range(4)]
        assignments(a[::-1],2,4)
        for col in (0,1,2,25):
            x=a.copy()
            x[-1,col]=x[0,col]
            with self.assertRaises(ValueError):assignments(x,2,4)
        with self.assertRaises(ValueError):assignments(a[1:],2,4)

    def test_resume_guards(self):
        import json,tempfile
        from pathlib import Path
        from frontier.cup import validate_plan,progress
        with tempfile.TemporaryDirectory() as root:
            p=Path(root)
            folder=p/'data'/'arena'
            reports=p/'reports'/'frontier-next'
            reports.mkdir(parents=True)
            (folder/'trial64').mkdir(parents=True)
            plans={'v13':{},'b':{'crown':4}}
            (reports/'bridge-result.json').write_text(json.dumps(
                {'rules':plans,'selected':{'name':'b'}}),encoding='utf8')
            f=folder/'frozen.json'
            f.write_text(json.dumps({'b':plans['b']}),encoding='utf8')
            for key in ('trial64','trial256','trial3'):validate_plan(key,p)
            f.write_text(json.dumps({'v13':{}}),encoding='utf8')
            with self.assertRaises(ValueError):validate_plan('trial3',p)
            (folder/'trial64'/'0-0-000.pending').touch()
            self.assertEqual(progress('trial64',folder),(0,10,0,24000))
            (folder/'trial64'/'0-0-000.npz').touch()
            self.assertEqual(progress('trial64',folder),(1,10,2400,24000))
            (folder/'trial64'/'0-0-001.npz').touch()
            with self.assertRaises(ValueError):progress('trial64',folder)


class GlanceTests(unittest.TestCase):
    def test_non_replacement(self):
        from frontier.glance import chance,finish
        from itertools import combinations
        from math import prod
        self.assertEqual(finish(0,0,3),0)
        self.assertAlmostEqual(finish(5,2,2),.7)
        self.assertAlmostEqual(finish(5,1,7),1)
        for probs in [[],[1,0,.5,.25],[.25,.5,.75,.25,.1,.8]]:
            for budget in range(8):
                exact=[1-prod(1-p for p in picks)
                       for picks in combinations(probs,min(budget,len(probs)))]
                self.assertAlmostEqual(chance(probs,budget),sum(exact)/len(exact))
        with self.assertRaises(ValueError):chance([-1],1)
        with self.assertRaises(ValueError):finish(4,5,1)

    def test_first_reply_limit(self):
        from frontier.glance import probability,COLS
        x=np.zeros((3,COLS),np.int32)
        x[0,:12]=[1,1,2,1,10,4,3,1,11,5,2,1]
        x[1,:8]=[2,0,1,1,12,2,1,1]
        x[2,:4]=[3,1,1,0]
        self.assertAlmostEqual(probability(x,1,False),1/6)
        self.assertEqual(probability(x,1,True),0)
        self.assertAlmostEqual(probability(x,2,True),2/3)
        self.assertAlmostEqual(probability(x,2,False),(1+1+.5*.4)/3)

    def test_tied_pairs(self):
        from frontier.glance import ranked,discrimination
        self.assertEqual(ranked([(.1,1),(.1,0),(.5,0)])['auc'],.25)
        self.assertIsNone(ranked([(.1,1)])['auc'])
        def case(p,y,style):
            return dict(start=2,style=style,win=dict(options=10,wins=2,hit=y,p=[[p]*4,[p]*4]))
        v=discrimination([case(.8,1,"a"),case(.7,0,"a"),case(.2,1,"b")])
        self.assertEqual(v['density']['within'],.5)
        self.assertEqual(v['check']['auc'],.5)
        self.assertEqual(v['check']['within'],1)

    def test_agrees_with_web_exact_replays(self):
        from frontier.glance import REPORT,web
        if not (REPORT/'cold.json').exists():
            self.skipTest('No cold.json')
        _,rows=web('cold')
        self.assertEqual(len(rows),144)
        a=next(r["win"] for r in rows if r["style"]=="reader3" and r["group"]==("A50",64,2)
               and r["seat"]==0)
        self.assertEqual([a[k] for k in ('ply','options','check','wins','hit')],[25,54,32,1,0])
        self.assertAlmostEqual(a["p"][1][2],3/32*3/7)
        self.assertAlmostEqual(a["p"][0][2],3/54*3/24)
        self.assertEqual(a["examples"][0]["move"],32927)
        b=next(r["win"] for r in rows if r["style"]=="reader5" and r["group"]==("A50",64,2)
               and r["seat"]==1)
        self.assertAlmostEqual(b["p"][1][2],1)
        self.assertEqual(b["examples"][0]["move"],32819)


class WebCross(unittest.TestCase):
    def test_cross_dimensions(self):
        from frontier.short_cross import schedule
        schedule=list(schedule())
        self.assertEqual(len(schedule),256)
        self.assertEqual(set(schedule),{(i,n,s)for i in range(64)for n in (64,256)for s in (0,1)})

    def test_cross_threshold(self):
        from frontier.short_cross_stats import diff,table
        def game(score):
            return dict(score=score,finish=dict(reason="checkmate"),tactics=dict(reader=[]))
        sample=[game(int(i<8 and seat==i%2))for i in range(32)for seat in range(2)]
        good=table(sample)
        self.assertEqual([good[k] for k in ("win_boards","win_both","mates","replicated")],[8,0,8,True])
        sample[0]=dict(game(None),tactics={},finish=dict(reason="limit"))
        self.assertFalse(table(sample)["replicated"])
        self.assertEqual(table(sample)["tactics_checked"],63)
        with self.assertRaises(KeyError):
            table([dict(game(1),tactics={})]+sample[1:])
        baseline=[game(0)]*64
        d=diff(sample,baseline)
        self.assertEqual((d["min"]["mean"],d["max"]["mean"]),(7/64,8/64))
        self.assertEqual([d[k]for k in ("same","improved","missing")],[56,7,1])


class WaitExperiment(unittest.TestCase):
    def test_first_is_white_only_for_chess(self):
        from frontier.narrow import takes_first
        self.assertEqual([takes_first(dict(start=m,actor=0)) for m in range(3)],[1,0,0])
        self.assertEqual([takes_first(dict(start=m,actor=1)) for m in range(3)],[0,1,1])

    def test_late_strata(self):
        from frontier.late_stats import contrast,value,strata,joint,MODELS
        fields=np.repeat(np.array([(i,j) for i in range(3) for j in range(2)]),48,axis=0)
        groups=strata(fields,False)
        x=(fields[:,1]==1).astype(float)
        diff=contrast(x,1-x)
        expected=100*(2*(51/417+426/1457+296/969)/3-1)
        self.assertAlmostEqual(value(diff,groups)["min"],expected,places=3)
        self.assertEqual(value(diff,groups)["minSE"],0)
        r=joint({m:diff for m in MODELS},groups,np.arange(288))
        self.assertEqual(r["plus"]["count"],144)
        self.assertAlmostEqual(r["plus"]["pct"],50+expected/2,places=3)
        with self.assertRaises(ValueError):
            strata(fields[:-1],False)

    def test_late_start_subset(self):
        from frontier.late_stats import value
        members = np.array([1,2])
        vals = np.array([-1.,0.,1.,-1.])
        est = value((vals,vals),[(members,1,4)])
        self.assertEqual((est["min"],est["plus"],est["equal"],est["minus"]),(50,1,1,0))
        # S²=0.5, n=2/4, 有限母集団補正後の標準誤差は sqrt(1/8)。
        self.assertAlmostEqual(est["minSE"],100/np.sqrt(8),places=3)
        self.assertEqual(value((vals,vals),[(members,1,2)])["maxSE"],0)

    def test_selection_report_preserves_order_and_blocks(self):
        from frontier.evidence import report_text
        before={"selected":{"b":"正規","a":"対照"},"groups":{"1-1":{"blocks":[(975861,30)]}}}
        saved=report_text(before)
        import json
        parsed=json.loads(saved)
        self.assertEqual(saved,report_text(parsed))
        parsed["groups"]["1-1"]["blocks"][0][0]+=1
        self.assertNotEqual(saved,report_text(parsed))
        changed=dict(before,selected={"a":"対照","b":"正規"})
        self.assertNotEqual(saved,report_text(changed))

    def test_late_reader_decision(self):
        from frontier.late_stats import contrast
        from frontier.late_reader import choose,gained
        d = np.array([[.2,0,.1,.1],[0,.1,0,0],[.08,.2,.2,.1],[.1,0,0,0]])
        p = choose(d)
        # 同じ枝の打切り、正方向の打切り、逆方向の改善。
        gains = gained(contrast([None,None,None,0],[None,1,1,1]),p["5"],p["0"])
        np.testing.assert_equal(gains[0],[0,0,-1,1])
        np.testing.assert_equal(gains[1],[0,0,0,1])
        with self.assertRaises(ValueError):
            choose([[0,0,1,np.nan]])

    def test_late_reader_visibility(self):
        from frontier.late_reader import choose,first_seen,pool
        d = np.array([[.05,0,.1,.1],[0,.1,0,0],[.049,.2,.2,.1],[-.02,0,.1,.1]])
        p = choose(d)
        keys = np.array([7,8,9,10])
        yes = np.array([True,True,False,True])
        t = first_seen(d,p,yes,~yes,keys,[(np.arange(4),1,4)])
        self.assertEqual(t["2"]["seen"]["ids"],[8,9])
        self.assertEqual(t["2"]["stillMinus"]["ids"],[9])
        self.assertEqual(t["3"]["stillPlus"]["ids"],[10])
        self.assertEqual(t["5"]["seen"]["n"],0)
        a,b = pool([([0,1],[1,1]),([.5,0],[.5,0])])
        np.testing.assert_equal(a,[.25,.5])
        np.testing.assert_equal(b,[.75,.5])

    def test_offer_only_when_every_defense_loses(self):
        from frontier.endplay import offer
        a={7:(-1,4,2,1),12:(-2,2,1,1),20:(-1,0,0,0)}
        self.assertEqual(offer(a),7)
        self.assertEqual(offer({**a,3:(-5,4,2,0)}),3)
        self.assertEqual(offer({**a,6:(-5,4,3,0)}),6)
        self.assertIsNone(offer({**a,6:(0,2,2,0)}))
        self.assertIsNone(offer({12:(-1,0,0,0)}))

    def test_endplay_outcomes(self):
        from frontier.endplay_match import path_stats,summary,JOBS
        with self.assertRaises(ValueError):
            path_stats([2,2,2])
        with self.assertRaises(ValueError):
            path_stats([-1,0,1])
        a=path_stats([-4,-6,0,-4,-2])
        self.assertEqual(a,dict(first=0,end=-1,back=2,lostAgain=True))
        b=path_stats([-1,-1,-1,-2,6,6])
        self.assertEqual(b,dict(first=-1,end=1,back=4,lostAgain=False))
        z=summary({i:dict.fromkeys(JOBS,v) for i,v in enumerate([a,a,b])},{"x":[0,1],"y":[2]})
        self.assertEqual(z["depth5"]["end"],[1,0,2])
        self.assertEqual(z["depth5"]["first"],[0,2,1])
        self.assertEqual(z["depth5"]["winningShapes"],1)
        self.assertEqual(z["depth5"]["shapeScore"],.5)

    def test_agency_in_reversi(self):
        from frontier.agency import check,labels
        def record(n,r,p=True,behind=True):
            return dict(possible=n,rescue=r,legal=3,passed=False,proxy=p,behind=behind,left=5)
        self.assertEqual(labels(record(0,2)), (False,False,True))
        self.assertEqual(labels(record(2,2)), (True,True,True))
        self.assertEqual(labels(record(3,3)), (True,False,True))
        with self.assertRaises(ValueError):
            labels(record(3,1))
        games=[[record(1,2),record(0,1),dict(record(2,3),passed=True)],
               [record(3,3)],[record(2,3,False,False)],[]]
        v=check(games)
        self.assertEqual((v["finished"],v["fixed"]),(4,3))
        self.assertEqual(v["other"]["all"]["nonloss"]["recall"],0)
        self.assertIsNone(v["behind"]["near"]["nonloss"]["precision"])
        b=v["behind"]["all"]
        self.assertEqual(b["nonloss"]["matrix"],[[0,0],[2,1]])
        self.assertEqual(b["nonloss"]["precision"],1/3)
        self.assertEqual(b["nonloss"]["gameWeighted"]["precision"],.5)
        self.assertEqual(b["oneReply"]["precision"],2/3)
        self.assertEqual(b["alsoLoss"]["precision"],0)
        self.assertEqual(b["games"],2)

    def test_agency_excludes_ambiguous_denominator(self):
        from frontier.agency import block
        rows=[dict(possible=0,rescue=1,legal=2,proxy=True)]*30
        good=dict(possible=2,rescue=2,legal=3,proxy=True)
        self.assertFalse(block([rows+[good]*29])["rejectAlone"])
        self.assertTrue(block([rows+[good]*30])["rejectAlone"])
        self.assertFalse(block([rows+[good]*31])["rejectAlone"])

    def test_late_bounds(self):
        from frontier.late_stats import contrast,classify,value
        d=contrast([0,None,1,1],[0,1,None,0])
        res=value(d,[(np.arange(4),1,4)])
        self.assertEqual((res["min"],res["max"],res["plus"],res["equal"],res["unresolved"]),(0,50,1,1,2))
        self.assertEqual([classify(i,3) for i in (3,30,31,None)],["now","middle","end","unused"])
        self.assertEqual(classify(31,31),"now")
        with self.assertRaises(ValueError):
            classify(29,31)


class ThirdTurnGate(unittest.TestCase):
    def test_order_of_quantifiers(self):
        from frontier.gate import verify,count
        # 乙の選択肢を減らして不利になった結果は認めない。複合条件は枝ごとに調べる。
        cell=[2,2,0,2,0,2]
        v=np.array([cell*5+[0,-4,6,0,0,1,12,110,1400,5200]])
        a=count(v)
        self.assertEqual(a["bothLost"],1)
        self.assertEqual((a["all"]["one"],a["all"]["either"],a["all"]["threshold80"]),(0,1,2))
        v[0,19]+=1
        with self.assertRaises(ValueError):
            verify(v)

    def test_entrance(self):
        from frontier.core import EVEN
        if not EVEN:self.skipTest("切り返しの独立版")
        from frontier.gate import ROOT,test
        doc=json.loads((ROOT/"reports/frontier-next/gate-checks-pure.json").read_text(encoding="utf8"))
        for r in doc["checks"][:4]:
            self.assertEqual(test(r["line"])[:-1].tolist(),r["want"])
        with self.assertRaises(ValueError):
            test(r["line"][:-1])


class OneFlipRules(unittest.TestCase):
    def test_timing_is_counted_after_play(self):
        from frontier.one_check import eligible
        from frontier.core import REV,GO
        self.assertTrue(eligible("one3",3,REV,3,1,4,1))
        self.assertFalse(eligible("one5",5,REV,3,1,4,1))
        self.assertFalse(eligible("one3",3,REV,5,-5,0,2))
        self.assertFalse(eligible("one3",3,REV,5,-1,-1,0))
        self.assertFalse(eligible("once3",3,REV,5,1,4,1))
        self.assertTrue(eligible("onceplus3",3,REV,5,-5,0,2))
        self.assertTrue(eligible("before3",3,REV,5,-1,4,2))
        self.assertFalse(eligible("one3",3,GO,3,0,-1,0))
        self.assertTrue(eligible("mix3",3,GO,3,0,-1,0))

    def test_distinct_opt_in(self):
        from frontier.one_build import encode,plan,decode
        from frontier.even_build import encode as classic
        choices=plan()
        self.assertEqual(len(choices),16)
        for key,spec in choices.items():
            if "even_from" not in spec:continue
            normal=decode(encode(spec))
            self.assertEqual(normal,{"count_test":0,**spec})
        with self.assertRaises(ValueError):classic(choices["one3"])
        with self.assertRaises(ValueError):encode(dict(choices["once3"],even_from=5))
        with self.assertRaises(ValueError):encode(dict(choices["one3"],even_from=2))
        with self.assertRaises(ValueError):encode(dict(choices["one3"],spark=1))


class FifthTurnProof(unittest.TestCase):
    def test_proof_order_and_witness(self):
        from frontier.fifth import AUX,CONDITIONS,VARS,WIDTH,overview
        import numpy as np
        data=np.zeros((1,WIDTH),dtype=np.int32)
        mat=data[0,:-len(AUX)].reshape(len(CONDITIONS),len(VARS))
        data[0,-len(AUX):]=[0,34,2,7,8,9]
        for i in (1,2,4,5):mat[i]=[1,1,1,2,0x8001,0x8001,0x8002]
        self.assertEqual(overview(data)["compare"],dict(both=0,onlyOne=1,onlyE3=0))
        for i,j,value in ((1,0,0),(1,2,2),(4,1,0),(1,4,15),(1,5,0),(1,6,0xC000),(3,3,3)):
            with self.subTest(i=i,j=j):
                old=mat[i,j]
                mat[i,j]=value
                with self.assertRaises(ValueError):overview(data)
                mat[i,j]=old

    def test_same_attempts(self):
        from frontier.core import ROOT
        folder=ROOT/"reports/frontier-next"
        checked=json.loads((folder/"fifth-checked.json").read_text(encoding="utf8"))
        common=None
        for key in ("reader","a50","b40"):
            doc=json.loads((folder/f"fifth-{key}.json").read_text(encoding="utf8"))
            self.assertEqual(checked["output"],doc["source"]["proof"])
            trials=doc["trials"]
            idx={(r["tag"],r["index"],r["label"],r["n"]) for r in trials}
            self.assertEqual(len(idx),len(trials))
            self.assertEqual({v for *_,v in idx},{2,3,5} if key=="reader" else {8,64,256})
            self.assertTrue(all(r["correct"] or not r["success"] for r in trials))
            curr={(t,i,m) for t,i,m,v in idx}
            self.assertEqual(len({(t,i) for t,i,m in curr}),checked["n"])
            self.assertEqual(len(trials),len(curr)*3)
            if common is not None:self.assertEqual(curr,common)
            common=curr


class ExitSearch(unittest.TestCase):
    def test_unknown_horizons_and_goals(self):
        from frontier.later import truth,summary
        import numpy as np
        x=np.array([[0,7,4,2,7,42,0,7,108,0,7,999,200]])
        self.assertEqual(truth(x)[0].tolist(),[[-1,-1,-1],[1,1,1],[1,1,1],[1,1,1]])
        b=np.array([[0,7,3]*3+[4,4,99,600]])
        self.assertEqual(summary(b)["noOfferSaved"],1)
        self.assertEqual(summary(b)["3"]["safe"],[0,1,0])
        self.assertEqual(truth(b)[0,-1].tolist(),[0,0,1])
        x[0,10]=1
        with self.assertRaises(ValueError):truth(x)

    def test_composite_and_validation(self):
        import numpy as np
        from frontier.later import cross,truth
        from frontier.regent import WIDTH,parts
        x=np.array([[7,7,1]*4+[1]])
        y=np.array([[0,0,1]*4+[1]])
        cross({"plus3":x,"one3":y})
        with self.assertRaises(ValueError):cross({"plus3":y,"one3":x})
        with self.assertRaises(ValueError):truth(x[:,:10])
        base=np.zeros((1,WIDTH),dtype=int)
        a,b=parts(base)
        b[0,0]=1
        a[0,3,0,0]=a[0,3,0,5]=1
        with self.assertRaises(ValueError):parts(base)

    def test_one_composite(self):
        from frontier.core import ONE
        if not ONE:self.skipTest("1枚返しの実験版")
        from frontier.later import solve,truth,ROOT
        r=json.loads((ROOT/"reports/frontier-next/later-witness.json").read_text(encoding="utf8"))
        item=next(x for x in r["cases"] if x["index"]==3022)
        for k in ("one3","even3","plus3","open3"):
            result=truth(solve(k,item["line"],262144)[None,:])[0].tolist()
            self.assertEqual(result,item["results"][k])
        self.assertEqual(item["results"]["one3"][-1],[1,0,0])
        self.assertEqual(item["results"]["even3"][0],[1,1,1])
        with self.assertRaises(ValueError):solve("one3",item["line"][:-1],5)

    def test_second_king(self):
        from frontier.core import EVEN,ROOT
        if not EVEN:self.skipTest("枚数比較実験")
        from frontier.regent import solve,parts
        r=json.loads((ROOT/"reports/frontier-next/later-witness.json").read_text(encoding="utf8"))
        item=next(x for x in r["cases"] if x["index"]==2267)
        a,b=parts(solve(item["line"])[None,:])
        self.assertGreater(b[0,4],0)
        self.assertFalse(a[0,2,0,0])
        self.assertTrue(a[0,2,1,0])
        with self.assertRaises(ValueError):solve(item["line"][:-1])


    def test_guarded_interval(self):
        import numpy as np
        from frontier.guarded import tighten,combine,interval
        b=interval(np.array([[[-1,-1,-1],[1,0,1],[1,0,1],[1,1,1]]]))
        self.assertEqual(b.tolist(),[[[0,1],[1,1],[1,1],[1,2],[1,2],[1,2],[1,2],[2,2]]])
        c=np.tile([0,2],(1,8,1));c[0,4]=2
        self.assertEqual(combine(c,b)[0,5].tolist(),[2,2])
        c[0,6]=1
        with self.assertRaises(ValueError):tighten(c)
        c[0,6]=2;c[0,0]=2
        with self.assertRaises(ValueError):combine(c,b)

    def test_guarded_witness(self):
        from frontier.core import ONE
        if not ONE:self.skipTest("1枚返しの実験版")
        from frontier.guarded import solve,ROOT
        r=json.loads((ROOT/"reports/frontier-next/later-witness.json").read_text(encoding="utf8"))
        line=lambda i:next(x["line"] for x in r["cases"] if x["index"]==i)
        self.assertEqual(solve("one3",line(3022),524288,False)[-1,:2].tolist(),[0,0])
        self.assertEqual(solve("one3",line(3022),524288)[0,:2].tolist(),[2,2])
        self.assertEqual(solve("one3",line(3207),524288)[-1,:2].tolist(),[0,0])
        self.assertEqual(solve("plus3",line(3207),524288)[:6,:2].tolist(),[[0,0]]*5+[[2,2]])
        self.assertEqual(solve("plus3",line(3207),1)[-1,:2].tolist(),[0,2])
        with self.assertRaises(ValueError):solve("one3",line(3207)[:-1],5000)
        with self.assertRaises(ValueError):solve("even3",line(3207),5000)


class ReadGraph(unittest.TestCase):
    def test_logic_matches_network(self):
        from frontier.graph_reads import raw,unpack
        from frontier.net import Net,fast,BITS,evaluate
        from frontier.core import NPL,NGL,NPOL
        import torch
        torch.set_num_threads(1)
        generator=torch.Generator().manual_seed(4280)
        with torch.inference_mode():
            net=fast(Net(1,16))
            a=torch.randint(-(1<<60),1<<60,(8,NPL),generator=generator)
            b=torch.rand((8,NGL),generator=generator)
            idx=torch.randint(0,NPOL,(8,79),generator=generator)
            z=raw(net,a,b,BITS)
            self.assertTrue(torch.equal(unpack(z,idx),evaluate(net,a,b,idx)))
            self.assertTrue(torch.equal(unpack(z,idx[:,3:5]),evaluate(net,a,b,idx[:,3:5])))


class TwinTrial(unittest.TestCase):
    def test_rule_checks(self):
        from frontier.core import TWIN,rules,rules_dict
        from frontier.twin_build import encode,plan
        sample=plan()["plus3-q"]
        self.assertEqual(encode(sample)["kpass"],2)
        for bad in (dict(again=1),dict(nocheck=1),dict(kpass=2),dict(quiet_king=1),dict(order=0)):
            with self.assertRaises(ValueError):encode({**sample,**bad})
        if not TWIN:
            with self.assertRaises(ValueError):rules(**sample)
            return
        for v in plan().values():
            encoded=rules(**v)
            self.assertEqual(encoded.tolist(),rules(**rules_dict(encoded)).tolist())

    def test_choice_position(self):
        from frontier.core import TWIN,State,GO,TO,KEEP,rules
        if not TWIN:self.skipTest("王二択での対局用")
        from frontier.twin_build import plan
        from frontier.twin_proof import apply
        line=[32895,32888,33088,32903,32951,32953,32897,33094,32999,33112,33028,33093,32963,33055,32770,33047,33071,32783,33147,33018,33104,32992,33148,33136,33096,33116,33150,33128,33149,33115,33107,33118,33142,33102,33114,33122,33126,49153,33110,49153,33097,49153,33121,49153,33098,49156,33099,33100,33106]
        for key in ("plus3","plus3-q"):
            s=State(GO,rules(**plan()[key]))
            for m in line:apply(s,m)
            self.assertEqual(s.moves().tolist(),[KEEP,TO] if key=="plus3" else [KEEP,TO,TO+3])
            for m in s.moves()[1:]:
                t=s.copy()
                t.apply(m)
                b=t.board()
                self.assertEqual((b.index("K"),b.index("k")),(15 if m==TO else 6,2))
                self.assertEqual(t.info()["turn"],1)
                mates=[]
                for move in t.moves():
                    u=t.copy()
                    u.apply(move)
                    if u.info()["reason"]==2:mates.append(int(move))
                self.assertEqual(mates,[16716] if m==TO else [])

    def test_routes(self):
        import numpy as np
        from frontier.routes import route
        rows=np.zeros((4,40))
        rows[:,7]=[1,2,3,1]
        rows[:,3]=[1,1,-1,0]
        rows[3,4]=9
        rows[:,28]=[0,-1,1,0]
        rows[2,31]=-1
        rows[:,9]=5;rows[1:3,10]=[3,15];rows[2,11]=1
        rows[:,8]=rows[:,9:12].sum(1)
        k=route(rows)
        self.assertEqual([k[j]for j in ("n","first","both","firstOwner","secondOwner")],[3,2,1,0.,1.])
        self.assertEqual(k["last"][1],2)
        self.assertEqual(k["brief"]["3"],1)
        rows[2,31]=1
        with self.assertRaises(ValueError):route(rows)


class FirstChoice(unittest.TestCase):
    def test_first_piece_and_player_roles(self):
        from frontier.rook_queen import labels,token,factors,jobs
        import numpy as np
        self.assertEqual(sorted(c for g in range(3) for c in labels(g)),list(range(16)))
        self.assertEqual(factors(15),["e5","R","B36","B36"])
        self.assertEqual(token(0),0x8000+64+27)
        self.assertEqual(token(15),0x8000+128+36)
        for g in range(3):
            for salt,(_,code,go,af) in jobs(np.zeros(24),g,100,3):
                self.assertIn(salt,range(100,103))
                self.assertEqual(go,1)
                self.assertEqual(factors(code)[2],"A36" if af else "B36")
                self.assertEqual((factors(code)[2]!=factors(code)[3]),g==2)

    def test_allocation(self):
        from frontier.rook_queen import compare
        import numpy as np
        scores=np.array([[.1*(k&1)+.3*bool(k&4)+.4*((k&10)==10) for k in range(16)]]*5)
        d=compare(scores)
        self.assertAlmostEqual(d["main"]["piece"]["value"],.3)
        for name,v in zip(("spot","piece","black","white"),(.2,.3,.2,.1)):
            self.assertAlmostEqual(d["shapley"][name]["value"],v)
        scores[0,1]=np.nan
        d=compare(scores)
        self.assertEqual(d["cut"],1)
        self.assertEqual(d["nComplete"],4)
        self.assertLess(d["main"]["piece"]["worst"][0],.3)
        self.assertGreater(d["main"]["piece"]["worst"][1],.3)

    def test_branch_uncertainty(self):
        from frontier.twin_play import contrast
        d=contrast([0,.5,None],[1,.5,0])
        self.assertEqual(d["delta"],.5)
        self.assertEqual(d["used"],2)
        self.assertAlmostEqual(d["worst"][0],0)
        self.assertAlmostEqual(d["worst"][1],1/3)


class MatchAssignmentTests(unittest.TestCase):
    def test_partial_subset_resume(self):
        from frontier.subbatch import assemble
        from frontier.arena import pack
        from tempfile import TemporaryDirectory
        with TemporaryDirectory()as folder:
            cache=Path(folder)/"piece.npz"
            calls=[]
            def execute(cfg,offset):
                calls.append(offset)
                if len(calls)==2:raise InterruptedError()
                m=cfg["n"]*3
                x=np.zeros((m,40))
                x[:,25]=np.arange(offset+1,offset+m+1)
                x[:,1]=np.arange(m)%3
                x[:,2]=np.arange(m)//3%2
                return dict(x=x,evals=1,calls=np.array([7,0],np.uint64),**pack([[1,2]for _ in x]))
            def play(seed=9):
                return assemble(dict(n=10,seed=seed),60,cache,12,"same",execute)
            with self.assertRaises(InterruptedError):play()
            data=play()
            self.assertEqual(calls,[60,72,72,84])
            self.assertEqual(data["calls"].tolist(),[21,0])
            self.assertEqual(data["evals"],3)
            self.assertEqual(data["x"][:,25].tolist(),list(range(61,91)))
            self.assertEqual(data["offsets"].tolist(),list(range(0,61,2)))
            with self.assertRaises(ValueError):play(seed=8)
            play()
            self.assertEqual(calls,[60,72,72,84])

    def test_same_lottery_in_each_opening(self):
        from frontier.matched import jobs,order
        arms={str(i):dict(start=m,prefix=[])for i,m in enumerate([2,0,1,2])}
        arms["3"]["a_first"]=1
        group=list(jobs(dict(arms=arms),10,4))
        view=np.array([v[:4]for v in group]).reshape(4,4,4)
        self.assertTrue((view[:,0,3]==view[:,3,3]).all())
        self.assertEqual(view[:,:,2].tolist(),[[0,0,0,1],[1]*4]*2)
        self.assertEqual(len(set(view[:,:,3].ravel())),12)
        rows=np.zeros((16,40))
        rows[:,:3]=view[:,:,:3].reshape(16,3)
        rows[:,25]=np.arange(1,17)
        self.assertEqual(order(rows[::-1],group).tolist(),list(reversed(range(16))))
        for k in (0,1,2,3,8,25):
            bad=rows.copy()
            bad[1,k]+=2
            with self.subTest(k=k),self.assertRaises(ValueError):
                order(bad,group)

    def test_white_downside(self):
        from frontier.responses import contrast
        a=np.zeros((4,40))
        b=np.zeros_like(a)
        a[:,3]=[1,-1,0,1]
        b[:,3]=[-1,-1,1,0]
        b[2,4]=9
        s=contrast(a,b)
        self.assertEqual(s["paired"],3)
        self.assertEqual(s["worst"],[.25,.50])
        self.assertEqual(s["up"],2)
        self.assertEqual(s["observed"],.5)
        self.assertLess(s["band"][0],.25)
        self.assertEqual(contrast(a,a)["band"],[0,0])

    def test_look_up_the_requested_arm(self):
        from frontier.route_grid import compare
        arms=dict.fromkeys("defabc")
        evidence=np.zeros((6,7),int)
        evidence[:,0]=10
        z=np.zeros((10,6,40))
        z[:,:,1]=[0,1,2,0,1,2]
        z[:,:,2]=(np.arange(10)%2)[:,None]
        z[:,:,5]=z[:,:,1]
        z[:,:,7]=1
        z[:,:3,3]=1
        report=compare(arms,dict(test=list("abc"),other=list("dec")),[z],[evidence])
        self.assertTrue(report["test"]["pooled"]["point"])
        self.assertEqual(report["other"]["pooled"]["first"],[1.,1.,.5])
        self.assertEqual(report["other"]["games"],30)


class ChancesTests(unittest.TestCase):
    def test_check_exit_distinguishes_first_check_from_later_check(self):
        from frontier.core import EVEN
        if not EVEN:
            self.skipTest("応答15の検査には FRONTIER_EVEN=1 が必要")
        from frontier.check_exit import options
        ru=rules(komi=2.5,hold1=0,hold2=15,limit1=0,limit2=0,right1=2,right2=3,
                 changes=2,again=0,kingp=8,safe=6,order=1,kpass=1,crown=8,spark=4,response=1)
        # 17 Bd2 18 Kxe2 19 Ng4。初手の王手を解いた場面だけ、無条件解禁なら逃げられる。
        gift=[32858,33122,33130,33106,33044,32908,33045,32818,33113,32910,32989,32869,
              32903,33048,33137,33037,32971,49154,788,1933]
        self.assertEqual(options(ru,gift),(0,1,0))
        # 256探索の 0-0-000 行45は移行後に王手が生じる。
        later=[32986,33122,33130,33106,32788,33138,33105,32844,32890,32945,33061,
               32814,49154,1307,2926,1827,3365,3834,3697]
        self.assertEqual(options(ru,later),(0,0,1))
        with self.assertRaises(ValueError):
            options(ru,later[:-1])

    def test_stay_by_wait_length_has_paired_bounds(self):
        from frontier.doorpair import compare
        a=np.zeros((8,26),dtype=np.int32)
        a[:,25]=np.arange(1,9)
        a[:,0]=np.arange(8)%2
        a[:,2]=(np.arange(8)//2)%2
        a[:,4]=[1,1,1,1,1,1,9,1]
        a[:,7]=[1,3,1,2,2,1,1,1]
        out=compare(a)
        self.assertEqual(out["stay15by23"],[[0,1],[2,0]])
        self.assertEqual(out["bounds"],[0,.5])
        a[-1,25]=18
        with self.assertRaises(ValueError):
            compare(a)

    def test_first_per_seat_and_period(self):
        from frontier.chances import first_indices
        t=np.zeros((8,len(FORCE)),np.int32)
        t[:,FORCE["game"]]=[0,0,0,0,0,0,1,2]
        t[:,FORCE["phase"]]=[1]*7+[2]
        t[:,FORCE["who"]]=[1,1,0,1,1,1,1,0]
        t[:,FORCE["step"]]=[13,15,15,16,30,31,3,16]
        self.assertEqual(list(first_indices(t)),[(0,1,"1-15"),(2,1,"1-15"),(3,1,"16-30"),
                                                 (5,1,"31+"),(6,1,"1-15"),(7,2,"16-30")])

    def test_later_unlock_with_no_offer_does_not_discard_a_loss(self):
        from frontier.reply23 import describe,F
        a=np.zeros((2,len(F)),np.int32)
        a[:,F["cLoss"]]=1
        a[:,F["bLoss"]]=1
        self.assertEqual(describe(a),dict(offer=False,now=False,wait=False,lose=True,win=False))
        a[0,F["bLoss"]]=0
        self.assertFalse(describe(a)["lose"])
        a[0,F["b5"]]=1
        self.assertTrue(describe(a)["win"])
        a[0,F["cLoss"]]=0
        with self.assertRaises(ValueError):
            describe(a)

    def test_win_proof_and_unresolved_are_distinct(self):
        from frontier.chances import facts,F
        a=np.zeros((2,len(F)),np.int32)
        a[1,F["move"]]=1
        a[0,F["offer"]]=a[0,F["a5"]]=1
        a[:,F["cLoss"]]=1
        a[1,F["b5"]]=1
        d=facts(a,1,False)
        self.assertEqual([d[k] for k in ("both","lossToWinNow","lossToWinLater","lossToWinEither")],[1]*4)
        a[1,F["b5"]]=0
        a[1,F["safeSites0"]]=3
        a[1,F["safeSites"]]=1
        d=facts(a,1,False)
        self.assertEqual((d["lossToWinLater"],d["mustCutToAvoidLoss"],d["heldAndNarrowed"]),(0,0,1))
        a[:,F["bLoss"]]=1
        d=facts(a,0,True)
        self.assertEqual((d["mustCutToAvoidLoss"],d["heldAndNarrowed"]),(1,0))
        a[1,F["cLoss"]]=0
        with self.assertRaises(ValueError):
            facts(a,1,False)


if __name__=="__main__":
    unittest.main()
