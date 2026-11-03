#!/usr/bin/env python3
import datetime, json, os, pathlib, subprocess, sys, urllib.request
from zoneinfo import ZoneInfo

root = pathlib.Path.home() / 'lifeos-expense-report'
root.mkdir(mode=0o700, exist_ok=True)
now = datetime.datetime.now(ZoneInfo('Asia/Jakarta'))
baseline_path = root / 'enabled-at'
if not baseline_path.exists(): raise SystemExit('Waktu aktivasi belum tersedia')
baseline = datetime.datetime.fromisoformat(baseline_path.read_text().strip())
test = '--test' in sys.argv
jobs = []
if test:
    jobs.append(('Mingguan', now.date() - datetime.timedelta(days=now.weekday()), now.date(), None))
else:
    day = baseline.astimezone(now.tzinfo).date()
    while day <= now.date():
        scheduled = datetime.datetime.combine(day, datetime.time(20), now.tzinfo)
        if baseline <= scheduled <= now:
            if day.weekday() == 6: jobs.append(('Mingguan', day-datetime.timedelta(days=6), day, root / ('weekly-'+day.isoformat())))
            if (day+datetime.timedelta(days=1)).month != day.month: jobs.append(('Bulanan', day.replace(day=1), day, root / ('monthly-'+day.isoformat())))
        day += datetime.timedelta(days=1)
    jobs = [job for job in jobs if not job[3].exists()]
if not jobs: sys.exit(0)
subprocess.run(['docker','cp',str(root/'expense_report.php'),'lifeos-app:/var/www/lifeos/lib/expense_report.php'],check=True,stdout=subprocess.DEVNULL)
php = '''require "/var/www/lifeos/db.php"; require "/var/www/lifeos/lib/expense_report.php"; $db=life_os_db(); $users=$db->query("SELECT id FROM app_users WHERE active=1")->fetchAll(PDO::FETCH_COLUMN); if(count($users)!==1) throw new RuntimeException("Expected one active user"); $GLOBALS["life_os_request_user_id"]=(int)$users[0]; $s=moneyline_source($db); $rows=moneyline_all($s["client"],$s["dataSourceId"]); if(count($rows)>=MONEYLINE_PAGE_SIZE*MONEYLINE_MAX_PAGES) throw new RuntimeException("Incomplete Notion data"); $z=new DateTimeZone("Asia/Jakarta"); echo expense_report_text($rows,$argv[1],new DateTimeImmutable($argv[2],$z),new DateTimeImmutable($argv[3],$z),$argv[4]==="1");'''
key = subprocess.run(['docker','exec','waha','sh','-c','printf %s "$WAHA_API_KEY"'],capture_output=True,text=True,check=True).stdout
if not key: raise SystemExit('WAHA key missing')
for label,start,end,marker in jobs:
    message = subprocess.run(['docker','exec','lifeos-app','php','-r',php,label,start.isoformat(),end.isoformat(),'1' if test else '0'],capture_output=True,text=True,check=True).stdout
    if test: message = '🧪 *Tes laporan ReLife*\n\n' + message
    if not message or len(message)>4000: raise SystemExit('Invalid report length')
    payload=json.dumps({'chatId':'6287898048001@c.us','session':'default','text':message},ensure_ascii=False).encode()
    req=urllib.request.Request('http://127.0.0.1:3000/api/sendText',data=payload,headers={'Content-Type':'application/json','X-Api-Key':key},method='POST')
    if marker:
        try:
            fd=os.open(marker,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
            with os.fdopen(fd,'w') as f: f.write('attempted\n')
        except FileExistsError: continue
    with urllib.request.urlopen(req,timeout=35) as response:
        if response.status < 200 or response.status >= 300: raise RuntimeError('WAHA rejected report')
    if marker: marker.write_text('sent\n')
    print(label + ': WAHA accepted')
