"""Chronological player-prop training/backtest from the bundled SQLite DB.
No current-game outcomes enter features: all player/team/snap features are shifted.
"""
from __future__ import annotations
import argparse, json, sqlite3
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import mean_absolute_error, mean_squared_error, brier_score_loss, log_loss, roc_auc_score

ROOT = Path(__file__).resolve().parents[2]
DB_DEFAULT = ROOT / 'training' / 'data' / 'gridironquant.db'
OUT = ROOT / 'public' / 'models' / 'player_props_validation.json'

TARGETS = {
 'QB': {'passing_yards':'passing_yards','passing_tds':'passing_tds','interceptions':'passing_interceptions','rushing_yards':'rushing_yards'},
 'RB': {'rushing_yards':'rushing_yards','receiving_yards':'receiving_yards','receptions':'receptions','rushing_tds':'rushing_tds','receiving_tds':'receiving_tds'},
 'WR': {'receiving_yards':'receiving_yards','receptions':'receptions','receiving_tds':'receiving_tds'},
 'TE': {'receiving_yards':'receiving_yards','receptions':'receptions','receiving_tds':'receiving_tds'},
}
BASE_STATS = ['passing_yards','passing_tds','passing_interceptions','attempts','completions','rushing_yards','rushing_tds','carries','receiving_yards','receiving_tds','receptions','targets','target_share','air_yards_share','wopr','passing_epa','rushing_epa','receiving_epa']


def load_data(db: Path) -> pd.DataFrame:
    with sqlite3.connect(db) as con:
        pg = pd.read_sql_query('SELECT * FROM fact_player_game', con)
        snaps = pd.read_sql_query('SELECT game_id, player, position, team, offense_pct FROM fact_snap_count', con)
        games = pd.read_sql_query('SELECT game_id, gameday, home_team, away_team, temp, wind, roof, surface FROM fact_game', con)
    # Join snaps by game + team + normalized player name. Unmatched snaps remain missing.
    pg['name_key'] = pg.player_display_name.fillna('').str.lower().str.replace(r'[^a-z0-9]','',regex=True)
    snaps['name_key'] = snaps.player.fillna('').str.lower().str.replace(r'[^a-z0-9]','',regex=True)
    snaps = snaps.sort_values('offense_pct').drop_duplicates(['game_id','team','name_key'], keep='last')
    df = pg.merge(snaps[['game_id','team','name_key','offense_pct']], on=['game_id','team','name_key'], how='left')
    df = df.merge(games, on='game_id', how='left')
    df['gameday'] = pd.to_datetime(df.gameday, errors='coerce')
    df = df[df.position.isin(['QB','RB','WR','TE'])].copy()
    df = df.sort_values(['player_id','gameday','season','week'])
    # Player's prior production and prior usage only.
    for col in BASE_STATS + ['offense_pct']:
        if col in df:
            grp = df.groupby('player_id', sort=False)[col]
            df[f'{col}_l4'] = grp.transform(lambda s: s.shift(1).rolling(4,min_periods=1).mean())
            df[f'{col}_l8'] = grp.transform(lambda s: s.shift(1).rolling(8,min_periods=1).mean())
    # Prior opponent defense allowance by position-relevant team outcomes.
    team = pg.groupby(['game_id','season','week','opponent_team'], as_index=False).agg(
        opp_pass_allowed=('passing_yards','sum'), opp_rush_allowed=('rushing_yards','sum'),
        opp_rec_allowed=('receiving_yards','sum'), opp_pass_td_allowed=('passing_tds','sum'),
        opp_rush_td_allowed=('rushing_tds','sum'), opp_rec_td_allowed=('receiving_tds','sum'))
    team = team.rename(columns={'opponent_team':'defense_team'}).sort_values(['defense_team','season','week'])
    for col in ['opp_pass_allowed','opp_rush_allowed','opp_rec_allowed','opp_pass_td_allowed','opp_rush_td_allowed','opp_rec_td_allowed']:
        team[f'{col}_l4'] = team.groupby('defense_team')[col].transform(lambda s:s.shift(1).rolling(4,min_periods=1).mean())
    df = df.merge(team[['game_id','defense_team']+[c for c in team if c.endswith('_l4')]], left_on=['game_id','opponent_team'], right_on=['game_id','defense_team'], how='left')
    # Stable pre-game context.
    df['is_home'] = (df.team == df.home_team).astype(float)
    df['wind'] = pd.to_numeric(df.wind, errors='coerce')
    df['temp'] = pd.to_numeric(df.temp, errors='coerce')
    return df


def metrics_binary(y, p):
    p=np.clip(np.asarray(p),1e-6,1-1e-6); y=np.asarray(y).astype(int)
    out={'n':int(len(y)),'prevalence':float(y.mean()),'brier':float(brier_score_loss(y,p)),'log_loss':float(log_loss(y,p,labels=[0,1]))}
    out['auc']=float(roc_auc_score(y,p)) if len(np.unique(y))==2 else None
    return out


def main():
    ap=argparse.ArgumentParser(); ap.add_argument('--db',type=Path,default=DB_DEFAULT); ap.add_argument('--out',type=Path,default=OUT); args=ap.parse_args()
    df=load_data(args.db)
    # One fixed, fully chronological protocol: train 2020-23, calibrate 2024, untouched test 2025.
    feature_cols=[c for c in df.columns if c.endswith('_l4') or c.endswith('_l8')] + ['is_home','wind','temp']
    feature_cols=list(dict.fromkeys(feature_cols))
    df[feature_cols]=df[feature_cols].replace([np.inf,-np.inf],np.nan)
    report={'version':'player-props-wf-v1','source':'gridironquant.db / fact_player_game + fact_snap_count + fact_game',
            'protocol':{'train_seasons':[2020,2021,2022,2023],'calibration_season':2024,'test_season':2025,
                        'feature_rule':'player/team rolling means shifted by one game; current-game outcomes excluded',
                        'snap_join':'game_id + team + normalized player name; unmatched snap share left missing'},
            'feature_count':len(feature_cols),'positions':{},'limitations':[
             'Backtest is one held-out season (2025), not proof of future performance.',
             'Player ID/name matching can leave snap share missing.',
             'No sportsbook odds or market closing lines were present in this evaluation.',
             'The live ESPN roster feed does not yet supply these exact lagged features; app projections remain experimental until runtime feature parity is implemented.' ]}
    for pos, targets in TARGETS.items():
      subpos=df[df.position==pos].copy(); posout={'rows':int(len(subpos)),'targets':{}}
      for public,target in targets.items():
        if target not in subpos: continue
        sub=subpos.dropna(subset=[target]).copy()
        tr=sub[sub.season<=2023]; cal=sub[sub.season==2024]; te=sub[sub.season==2025]
        if len(tr)<250 or len(cal)<50 or len(te)<50: continue
        Xtr=tr[feature_cols].fillna(-999).to_numpy(dtype=np.float32); ytr=tr[target].to_numpy(dtype=float)
        Xcal=cal[feature_cols].fillna(-999).to_numpy(dtype=np.float32); ycal=cal[target].to_numpy(dtype=float)
        Xte=te[feature_cols].fillna(-999).to_numpy(dtype=np.float32); yte=te[target].to_numpy(dtype=float)
        reg=RandomForestRegressor(n_estimators=25,min_samples_leaf=20,max_features=.8,max_depth=7,n_jobs=2,random_state=17)
        reg.fit(Xtr,ytr); pred=reg.predict(Xte)
        targetout={'regression':{'n_train':len(tr),'n_test':len(te),'mae':float(mean_absolute_error(yte,pred)),
                                'rmse':float(mean_squared_error(yte,pred)**.5),'baseline_mean_mae':float(mean_absolute_error(yte,np.full(len(yte),ytr.mean())))}}
        # Calibrated probabilities for TD and meaningful yardage/volume lines.
        lines=[]
        if 'yards' in target:
            lines = ([200,250,300] if pos=='QB' and target=='passing_yards' else
                     [50,100] if target in ('rushing_yards','receiving_yards') else [])
        elif target=='receptions': lines=[4,6]
        elif 'tds' in target: lines=[1]
        probs={}
        for line in lines:
            ytrb=(ytr>=line).astype(int); ycalb=(ycal>=line).astype(int); yteb=(yte>=line).astype(int)
            if ytrb.min()==ytrb.max() or ycalb.min()==ycalb.max() or yteb.min()==yteb.max(): continue
            clf=RandomForestClassifier(n_estimators=25,min_samples_leaf=30,max_features=.8,max_depth=7,n_jobs=2,class_weight='balanced',random_state=23)
            clf.fit(Xtr,ytrb)
            pcal=np.clip(clf.predict_proba(Xcal)[:,1],1e-5,1-1e-5)
            zcal=np.log(pcal/(1-pcal)).reshape(-1,1)
            calibrator=LogisticRegression(C=1e6,solver='lbfgs').fit(zcal,ycalb)
            ptest=np.clip(clf.predict_proba(Xte)[:,1],1e-5,1-1e-5)
            ztest=np.log(ptest/(1-ptest)).reshape(-1,1)
            p=calibrator.predict_proba(ztest)[:,1]
            probs[str(line)]=metrics_binary(yteb,p)
        targetout['calibrated_over_lines']=probs
        posout['targets'][public]=targetout
      report['positions'][pos]=posout
    args.out.parent.mkdir(parents=True,exist_ok=True); args.out.write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps({'output':str(args.out),'feature_count':len(feature_cols),'positions':{p:{'rows':v['rows'],'targets':list(v['targets'])} for p,v in report['positions'].items()}},indent=2))

if __name__=='__main__': main()
