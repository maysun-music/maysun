#!/usr/bin/env python3
"""Local, non-AI thumbnail generation for MAYSUN's show archive."""
import argparse, collections, datetime, json, os, pathlib, re, shutil, subprocess, tempfile, time, unicodedata
from pathlib import Path

VIDEOS = {'.mp4', '.mov', '.m4v', '.webm', '.mkv'}
IMAGES = {'.jpg', '.jpeg', '.png', '.webp'}
MEDIA = VIDEOS | IMAGES
DATE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
FILE_DATE = re.compile(r'^(\d{4})-?(\d{2})-?(\d{2})(?=[_ .-]|$)')
OUT = Path('assets/images/show_thumbs')

def normalize(s):
    s = str(s or '')
    try: s = s.encode('latin1').decode('utf8')
    except (UnicodeEncodeError, UnicodeDecodeError): pass
    s = unicodedata.normalize('NFKC', s)
    s = ''.join(c for c in s if unicodedata.category(c) != 'Cf')
    return ' '.join(s.split()).casefold()

def slug(s):
    return re.sub(r'[^a-z0-9]+', '-', unicodedata.normalize('NFKD', str(s)).encode('ascii','ignore').decode().lower()).strip('-')

def label(post, name):
    return next((v for v in post.get('label_values',[]) if v.get('label') == name), {})

def export_posts(roots):
    """Read only post metadata and index local media filenames. Never read DMs."""
    lookup, files = collections.defaultdict(list), collections.defaultdict(list)
    for root in roots:
        if not root.is_dir():
            print(f'Export folder not found: {root}'); continue
        for p in root.rglob('*'):
            if p.is_file() and p.suffix.lower() in MEDIA:
                files[p.name].append(p.resolve())
            elif p.is_file() and re.fullmatch(r'posts(?:_\d+)?\.json', p.name, re.I):
                try: posts = json.loads(p.read_text(encoding='utf8'))
                except (OSError, ValueError) as e:
                    print(f'Skipping {p.name}: {e}'); continue
                if not isinstance(posts,list): continue
                for post in posts:
                    media = label(post,'Media').get('media') or post.get('media') or []
                    cap = label(post,'Caption').get('value') or next((m.get('title') for m in media if m.get('title')), '')
                    key = normalize(cap)
                    if not key: continue
                    paths = [Path(m['uri']).name for m in media if isinstance(m.get('uri'),str) and Path(m['uri']).suffix.lower() in MEDIA]
                    if paths: lookup[key].append(tuple(sorted(paths,key=lambda name: Path(name).suffix.lower() not in VIDEOS)))
    return lookup, files

def choose_export(show, lookup, files):
    for p in show.get('instagram_posts') or []:
        options = set(lookup.get(normalize(p.get('caption')), []))
        if len(options) != 1: continue
        for name in next(iter(options)):
            paths = list(dict.fromkeys(files.get(name, [])))
            if len(paths) == 1: return paths[0]
    return None

def get_clip_date(p):
    m = FILE_DATE.match(p.stem)
    return '-'.join(m.groups()) if m else None

def clips_index(folder, watch=False):
    result=collections.defaultdict(list)
    if not folder.is_dir(): return result
    for p in folder.iterdir():
        if p.is_file() and p.suffix.lower() in MEDIA and get_clip_date(p):
            # Avoid files still being copied/rendered during a watch cycle.
            if watch and time.time()-p.stat().st_mtime < 20: continue
            result[get_clip_date(p)].append(p)
    return result

def choose_clip(show, dates, clips):
    options=clips.get(show['date'],[])
    if len(options) == 1 and dates[show['date']] == 1: return options[0]
    venue=slug(show['venue'])
    specific=[p for p in options if venue and venue in slug(p.stem)]
    if len(specific)==1: return specific[0]
    return None

def ffmpeg_path(name):
    local=Path.home()/'bin'/name
    return str(local) if local.is_file() else shutil.which(name)

def make_thumbnail(source, dest, ffmpeg, ffprobe):
    # Take a frame at 20% of the duration, capped at 5 seconds, for short excerpts.
    dur=0
    if ffprobe:
        try:
            r=subprocess.run([ffprobe,'-v','error','-show_entries','format=duration','-of','default=nw=1:nk=1',str(source)],capture_output=True,text=True,check=True,timeout=30)
            dur=float(r.stdout.strip())
        except (ValueError,subprocess.SubprocessError): pass
    t=max(0,min(5,dur*.2))
    dest.parent.mkdir(parents=True,exist_ok=True)
    # Temporary file alongside intended thumbnail; never overwrite source media.
    with tempfile.NamedTemporaryFile(suffix='.jpg',dir=dest.parent,delete=False) as f:
        tmp=Path(f.name)
    try:
        for seek in ([None] if source.suffix.lower() in IMAGES else [t,0]):
            seek_args=[] if seek is None else ['-ss',str(seek)]
            r=subprocess.run([ffmpeg,'-hide_banner','-loglevel','error','-y',*seek_args,'-i',str(source),'-map','0:v:0','-frames:v','1','-vf',r'scale=min(400\,iw):-2','-q:v','3',str(tmp)],capture_output=True,text=True,timeout=120)
            if r.returncode==0 and tmp.stat().st_size>0:
                # Preserve existing artwork if another run created the same thumbnail.
                if not dest.exists(): os.replace(tmp,dest)
                return True
        print(f'  FFmpeg could not extract {source.name}: {r.stderr.strip()[:180]}')
        return False
    finally:
        tmp.unlink(missing_ok=True)

def update_once(repo, inbox, lookup, files, ffmpeg, ffprobe, dry_run=False, watch=False):
    path=repo/'data/shows.json'
    original=path.read_text(encoding='utf8')
    shows=json.loads(original)
    if not isinstance(shows,list): raise ValueError('shows.json must contain an array')
    dates=collections.Counter(s.get('date') for s in shows)
    clips=clips_index(inbox,watch)
    planned=changes=0
    missing=[]
    for show in shows:
        date=show.get('date','')
        if show.get('type')!='past' or not DATE.fullmatch(date) or show.get('youtube_url') or not show.get('instagram_posts'): continue
        current=show.get('thumb')
        if current and (repo/current).is_file(): continue
        source=choose_clip(show,dates,clips) or choose_export(show,lookup,files)
        if not source:
            missing.append(f'{date} | {show.get("venue","")}')
            continue
        name=date+'_'+slug(show.get('venue','show'))+'.jpg'
        dest=OUT/name
        planned+=1
        print(f'{date} | {show.get("venue","")} <- {source.name}')
        if dry_run: continue
        if (repo/dest).exists() or make_thumbnail(source,repo/dest,ffmpeg,ffprobe):
            show['thumb']=dest.as_posix()
            changes+=1
    if changes:
        # Avoid saving over edits made in the editor during extraction.
        if path.read_text(encoding='utf8')!=original:
            print('shows.json changed while processing. Run again to link the generated images.')
            return changes, missing
        with tempfile.NamedTemporaryFile(mode='w',encoding='utf8',dir=path.parent,suffix='.tmp',delete=False) as f:
            json.dump(shows,f,ensure_ascii=False,indent=2);f.write('\n'); tmp=Path(f.name)
        try:
            if path.read_text(encoding='utf8')==original:
                os.replace(tmp,path)
            else: print('shows.json changed. Run again to link the generated images.')
        finally: tmp.unlink(missing_ok=True)
        print(f'{changes} thumbnail(s) linked in data/shows.json. Review in GitHub Desktop before committing.')
    if dry_run: print(f'Would create/link {planned} thumbnail(s). No files changed.')
    if not watch:
        print(f'{len(missing)} captioned performance(s) without YouTube or a local source:')
        for line in missing: print('  '+line)
    return changes, missing

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--repo',type=Path,default=Path.cwd(),help='Website checkout containing data/shows.json (default: current directory)')
    p.add_argument('--export',type=Path,action='append',default=[],help='Extracted Instagram export folder; repeat for multiple parts')
    p.add_argument('--clips',type=Path,default=Path.home()/'Movies/MAYSUN/Show-Thumbnail-Inbox',help='Folder with YYYY-MM-DD_venue.mp4 or .jpg files')
    p.add_argument('--dry-run',action='store_true',help='Report matches without writing or processing')
    p.add_argument('--watch',action='store_true',help='Watch the clip folder and shows.json until Ctrl-C')
    args=p.parse_args()
    if args.watch and args.dry_run: p.error('--watch and --dry-run cannot be used together')
    repo=args.repo.expanduser().resolve()
    if not (repo/'data/shows.json').is_file(): p.error('Run from the website checkout or specify --repo')
    inbox=args.clips.expanduser().resolve()
    ffmpeg,ffprobe=ffmpeg_path('ffmpeg'),ffmpeg_path('ffprobe')
    if not args.dry_run and not ffmpeg: p.error('FFmpeg not found in ~/bin or PATH')
    lookup,files=export_posts([x.expanduser().resolve() for x in args.export])
    if args.watch:
        inbox.mkdir(parents=True,exist_ok=True)
        print(f'Watching {inbox}\nCtrl-C to stop. Drop one clip or photo per show named YYYY-MM-DD_venue.mp4 or .jpg.',flush=True)
        last=None
        while True:
            try:
                # Recheck only when inbox or JSON changes; wait 20 sec after the latest file edit.
                sig=((repo/'data/shows.json').stat().st_mtime_ns,tuple(sorted((x.name,x.stat().st_size,x.stat().st_mtime_ns) for x in inbox.iterdir() if x.is_file() and x.suffix.lower() in MEDIA)))
                settling=any(time.time()-x[2]/1e9<20 for x in sig[1])
                if not settling and sig!=last:
                    update_once(repo,inbox,lookup,files,ffmpeg,ffprobe,watch=True);last=sig
                time.sleep(5)
            except KeyboardInterrupt: print('\nStopped.');break
            except (OSError,ValueError,subprocess.SubprocessError) as e:
                print(f'Waiting for stable input: {e}',flush=True);time.sleep(5)
    else:
        update_once(repo,inbox,lookup,files,ffmpeg,ffprobe,args.dry_run)

if __name__=='__main__': main()
