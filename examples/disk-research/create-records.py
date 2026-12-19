import json, re, statistics, subprocess, sys
from pathlib import Path
repo = sys.argv[1]
revision='b2f954e6a32b2f78eaa45fa5ac823cbd2d1afabb'
base=f'https://github.com/kotoba-lang/kotoba-lang/blob/{revision}/docs/evidence/'
evidence=[]
records=[]
def source(id,file,folder='small-file-filesystem-20261201'):
    relative=f'{folder}/{file}'
    evidence.append(dict(evidenceId=id,label=file,url=base+relative,revision=revision))
    return subprocess.check_output(['git','-C',repo,'show',f'{revision}:docs/evidence/{relative}'],text=True)
def metric(id,label,scope,src,value,statistic='median'):
    records.append(dict(recordId=id,label=label,status='measured',scope=scope,valueMs=value,statistic=statistic,evidenceId=src))
def suite(key,data,scope,src):
    for name,result in data.items():
        if 'samples_ms' not in result: continue
        samples=result['samples_ms']
        metric(f'{key}-{name}',name.replace('_',' '),scope,src,statistics.median(samples),'single observation' if len(samples)==1 else 'median')
for src,file in [('mac-images','macos-images-10k.json'),('linux','linux-10k.json')]:
    data=json.loads(source(src,file))
    for fs,entry in data['filesystems'].items():
        scope=f'{fs} on matched macOS sparse images' if src=='mac-images' else f'{fs} in the same Linux guest'
        for group in ('posix','development_commands'):
            section=entry.get(group,{})
            suite(f'{src}-{fs}',section.get('results',section),scope,src)
data=json.loads(source('mac-native','native-and-pack-10k.json'))
for key,entry in data.items():
    suite(key,entry.get('results',entry),{
        'native_apfs':'Native APFS on macOS',
        'native_apfs_development':'Synthetic development commands on native APFS',
        'git_pack':'Git Pack blob access',
        'awai_otehon':'Hosted Awai Otehon verified Pack access',
    }[key],'mac-native')
data=json.loads(source('wnfs','wnfs-small.json'))
for key in ('seal_ms','open_lazy_ms','full_path_resolution_and_read_ms'):
    metric('wnfs-'+key,key.replace('_',' '),'Hosted WNFS, 1,000 paths', 'wnfs',data[key],'single observation')
raw='raw-ipld-metadata-20261201'
text=source('raw-r1','raw.edn',raw)
for field,values in re.findall(r':([\w-]+-ms) \[([\d. ]+)\]',text):
    metric('raw-r1-'+field,field.replace('-',' '),'Awai R1, APFS-backed regular image','raw-r1',statistics.median(map(float,values.split())))
for field,value in re.findall(r':([\w-]+-ms) ([\d.]+)',text):
    metric('raw-r1-'+field,field.replace('-',' '),'Awai R1, APFS-backed regular image','raw-r1',float(value),'single observation')
text=source('virtual','virtual-read.edn',raw)
for transport in ('file','virtual'):
    pairs=re.findall(r':'+transport+r' \{:scan-ms ([\d.]+), :ranges-ms ([\d.]+)',text)
    assert len(pairs)==5
    for col,label in enumerate(('full-scan','random-ranges')):
        metric(transport+'-'+label,label.replace('-',' '),f'Awai R1 paired transport {transport}, same APFS backing','virtual',statistics.median(float(p[col]) for p in pairs))
for key,file in [('metadata','metadata.json'),('native-control','native-forest-file-io.json'),('apfs-posix','posix-apfs-mutations.json')]:
    data=json.loads(source(key,file,raw))
    if key=='metadata':
        for method in ('scan','indexed'):
            suite('metadata-'+method,data[method],'SQLite in-memory 10,000-row metadata control',key)
    elif key=='native-control':
        for case in data['cases']:
            name=case['control'] or 'positive'
            metric('native-control-'+name,name,'Kotoba native Forest fixture suite including process startup',key,case['median_ms'])
    else:
        suite(key,data['results'],'APFS POSIX mutation control',key)
evidence.append(dict(evidenceId='publication',label='Merged publication PR',url='https://github.com/kotoba-lang/kotoba-lang/pull/912',revision=revision))
for id,route,sha in [('en','/research/disk-format-filesystem-20261201/','44204cbc01745a8fb637f7394af8394ea2c475af2f92e7c6a25e557cb64819d8'),('ja','/ja/research/disk-format-filesystem-20261201/','8ee0dc8c80a94dd76e910a1d324ff46db9e608c6b4c28b0cd5ede914b2775804'),('sitemap','/sitemap.xml','d8ec6003e931c1dd24158125753ce1b827158ff0205da7fa3650fd69cc11b824')]:
    records.append(dict(recordId='published-'+id,label=id,status='published',scope='HTTP 200 and candidate SHA-256 matched on 2026-12-01 JST; Cloudflare version e0fa6102-8eab-4658-92b8-eba584d4a896',evidenceId='publication',url='https://kotoba-lang.org'+route,sha256=sha))
source('scope','README.md',raw)
for id,label,scope,ticket in [
 ('kotoba-posix-mount','Kotoba POSIX mount','Runnable native mount unavailable; native Forest I/O is a separate control','KOTOBA-993'),
 ('awai-raw-physical','Awai physical raw device','Physical adapter and dedicated medium needed; virtual block measurements use APFS backing','AWAI-4107'),
 ('physical-power-loss','Physical power loss','No hardware flush or power-loss qualification','AWAI-4107'),
 ('cold-cache','Cold cache','Recorded filesystem comparison uses warm or uncontrolled caches','KOTOBA-1008'),
 ('real-project-build','Actual project build','Make workload used a synthetic dependency graph','KOTOBA-1008'),
]:
    records.append(dict(recordId=id,label=label,status='unmeasured',scope=scope,evidenceId='scope',url='https://linear.app/kotobalabs/issue/'+ticket))
assert len({r['recordId'] for r in records})==len(records)
Path('examples/disk-research/records.json').write_text(json.dumps(dict(DiskResearchEvidence=evidence,DiskResearchRecord=records),ensure_ascii=False,indent=2)+'\n')
print(len(evidence),len(records))
