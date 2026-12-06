"""Builds songs.json, the catalogue behind the online search.

python tools/make-songs.py FOLDER, where FOLDER holds these three files:
  tree-library.json  api.github.com/repos/musetrainer/library/git/trees/HEAD?recursive=1
  manifest.csv       data/manifest.csv from github.com/GCraftsman/pd-score-corpus
  index.json         index.json from github.com/owoswsoffical-debug/magic-music-notes

The last two are selections from PDMX (CC BY 4.0, zenodo.org/records/15571083), a collection of scores that
were uploaded to MuseScore as public domain. Those labels are often wrong for modern songs. So only
music by composers who died long ago, and well-known traditional songs, is kept. The scores themselves stay
where they are: the app fetches one when it is opened, always from the exact version named here.
"""
import collections, csv, json, pathlib, re, sys, unicodedata

SOURCES = [
    'musetrainer/library@9128876f6164d96997c877a2be843349a32bdabb',
    'GCraftsman/pd-score-corpus@51babe7ae69b67d34887d4e7be1b9984ded4580b',
    'owoswsoffical-debug/magic-music-notes@477aa86a652a06744e8be78d6f7e9a0981633de1',
]
FOLDER = pathlib.Path(sys.argv[1])

COMPOSERS = {
    'J. S. Bach': r'(?<!p\.d\.q\. )(?<!pdq )(?<!sebastian )\bbach\b|johann seb\w* bach|j\.? ?s\.? ?bach', 'Beethoven': r'be+t+h?o+ven', 'Mozart': r'mozart', 'Chopin': r'chopin',
    'Schubert': r'schubert', 'Schumann': r'schumann', 'Brahms': r'brahms', 'Tchaikovsky': r'(tch|tsch|ch|cz)aj?[iy]?k[oó][wv]s?k[iy]j?', 'Handel': r'\bh(a|ae|ä)ndel',
    'Haydn': r'haydn', 'Vivaldi': r'vivaldi', 'Pachelbel': r'pac?hh?elbel', 'Satie': r'\bsatie\b', 'Debussy': r'debussy', 'Ravel': r'\bravel\b', 'Grieg': r'\bgrieg\b',
    'Liszt': r'\bliszt\b', 'Mendelssohn': r'mendels+ohn', 'Burgmüller': r'burgm(u|ue)ller', 'Czerny': r'czerny', 'Clementi': r'clementi\b', 'Kuhlau': r'kuhlau',
    'Diabelli': r'diabelli', 'Scarlatti': r'scarlatti', 'Rameau': r'rameau', 'Couperin': r'couperin', 'Telemann': r'telemann', 'Purcell': r'henry purcell|\bh\.? ?purcell',
    'Scott Joplin': r'scott joplin|^joplin', 'Albéniz': r'albeniz', 'Granados': r'granados', 'Fauré': r'\bfaure\b', 'Dvořák': r'dvorak', 'Mussorgsky': r'mus+orgsk[iy]',
    'Rimsky-Korsakov': r'korsakov', 'Borodin': r'borodin', 'Rachmaninoff': r'ra[ck]hmanin', 'Scriabin': r's[ck]r[iy]abin', 'Verdi': r'giuseppe verdi|^verdi|\bg\.? ?verdi',
    'Puccini': r'puccini', 'Rossini': r'rossini', 'Bizet': r'\bbizet\b', 'Offenbach': r'offenbach', 'Johann Strauss': r'joh?ann? strauss|\bj\.? ?strauss',
    'Elgar': r'\belgar\b', 'Holst': r'\bholst\b', 'MacDowell': r'edward macdowell', 'Gurlitt': r'gurlitt', 'Köhler': r'louis kohler', 'Stephen Heller': r'stephen heller',
    'John Field': r'john field', 'C. M. von Weber': r'maria von weber|^weber', 'Gluck': r'\bgluck\b', 'Paganini': r'paganini', 'Wagner': r'richard wagner|^wagner|\br\.? ?wagner',
    'Saint-Saëns': r'saint.?saens', 'César Franck': r'cesar franck', 'Massenet': r'massenet', 'Gounod': r'gounod', 'Chaminade': r'chaminade', 'Sousa': r'\bsousa\b',
    'Stephen Foster': r'stephen (c\w*\.? )?foster', 'Franz Gruber': r'franz (x\w*\.? )?gruber', 'Christian Petzold': r'petzold', 'John Dowland': r'dowland',
    'William Byrd': r'william byrd', 'Corelli': r'corelli', 'Boccherini': r'boccherini', 'Smetana': r'smetana', 'Johann Hummel': r'hummel', 'Waldteufel': r'waldteufel',
}
# Modern people who share a name, and a famous forgery
NEVER = re.compile(r'lloyd|jack wagner|bacharach|p\.? ?d\.? ?q\.? bach|skid row|sebastian bach \(|zimmer|elfman|williams|shimomura|uematsu|giazotto')
TRADITIONAL = r'''amazing grace|auld lang syne|greensleeves|scarborough fair|what child is this|silent night|jingle bells|deck the hall|o come,? all ye faithful|adeste fideles
joy to the world|o holy night|we wish you a merry|god rest (ye|you) merry|the first no[ew]l|away in a manger|hark!? the herald|o christmas tree|o tannenbaum|good king wenceslas
carol of the bells|o little town of bethlehem|the holly and the ivy|angels we have heard|coventry carol|we three kings|it came upon (a|the) midnight|up on the house ?top
twinkle,? twinkle|mary had a little lamb|old macdonald|row,? row,? row|london bridge|frere jacques|are you sleeping|itsy bitsy|yankee doodle|when the saints|home on the range
oh!? susanna|swanee river|old folks at home|my old kentucky home|camptown races|beautiful dreamer|danny boy|londonderry air|loch lomond|molly malone|the skye boat song|skye boat song
shenandoah|down by the river(side)?|swing low|wade in the water|go down,? moses|the house of the rising sun|house of the rising sun|red river valley|clementine|oh my darling
la cucaracha|sakura|korobeiniki|kalinka|hava nagila?h?|bella ciao|o sole mio|santa lucia|funiculi|happy birthday|ah!? vous dirai|au clair de la lune|alouette
itsy|this old man|pop goes the weasel|hickory dickory|baa,? baa|hush,? little baby|rock-?a-?bye|chopsticks|aura lee|star.spangled banner|la marseillaise|god save the (king|queen)
the entertainer|maple leaf rag|drunken sailor|whiskey in the jar|wild rover|star of the county down|the parting glass|wayfaring stranger|simple gifts|battle hymn|dixie'''.replace('\n', '|')
TRAD = re.compile(rf'^(the |an? )?({TRADITIONAL})\b')
UNKNOWN = re.compile(r'^$|trad|misc|anon|folk|public domain|unknown|composer|carol|hymn|english|irish|scottish|french|german|american|russian|spiritual|arr')
# Names people search for, and how to recognise the piece: composer, then words in the title
NICK = [line.split(' = ') for line in r"""
moonlight sonata = Beethoven = sonata n\S* ?14|op\.? ?27,? n\S* ?2
pathetique = Beethoven = op\.? ?13
fur elise = Beethoven = woo ?59
ode to joy = Beethoven = symphony n\S* ?9|op\.? ?125
turkish march rondo alla turca = Mozart = k\.? ?331
eine kleine nachtmusik little night music = Mozart = k\.? ?525
clair de lune = Debussy = suite bergamasque
four seasons spring summer autumn winter = Vivaldi = quattro stagioni
canon in d = Pachelbel = p\.? ?37
hungarian rhapsody = Liszt = s\.? ?244
liebestraum = Liszt = s\.? ?541
in the hall of the mountain king morning mood = Grieg = peer gynt
raindrop prelude = Chopin = op\.? ?28 n\S* ?15
revolutionary etude = Chopin = op\.? ?10 n\S* ?12
winter wind etude = Chopin = op\.? ?25 n\S* ?11
minute waltz = Chopin = op\.? ?64 n\S* ?1
traumerei dreaming = Schumann = kinderszenen
album for the young = Schumann = jugend
well-tempered clavier = J. S. Bach = bwv\.? ?8(4[6-9]|[5-8]\d|9[0-3])
air on the g string = J. S. Bach = bwv\.? ?1068
jesu joy of mans desiring = J. S. Bach = bwv\.? ?147
toccata and fugue = J. S. Bach = bwv\.? ?565
minuet in g = J. S. Bach = anh\.? ?114
nutcracker = Tchaikovsky = sugar plum|waltz of the flowers
wedding march = Mendelssohn = midsummer|sommernachtstraum
can-can = Offenbach = orphee aux enfers
""".strip().splitlines()]

plain = lambda t: ''.join(c for c in unicodedata.normalize('NFD', t or '') if not unicodedata.combining(c)).lower()
tidy = lambda t: re.sub(r'\s+', ' ', (t or '').replace('�', '')).strip()

songs, seen = [], set()


def add(source, path, title, who, also=''):
    title = re.sub(r'\s*\((real audio|A = \d+ Hz)\)|\s*- Harpsichord sound', '', title).replace('_', ' ').strip(' -')
    if not title or len(title) > 100 or re.search(r'[\x80-\x9f]|â|Ã|ï¼', title) or not re.fullmatch(r'[\w./-]+', path): return
    if title.islower() or title.isupper(): title = title[0].upper() + title[1:].lower()
    t = plain(title)
    if (t, who) in seen: return
    seen.add((t, who))
    words = ' '.join([plain(also)] + [n for n, by, rx in NICK if by == who and re.search(rx, t + ' ' + plain(also))])
    extra = ' '.join(dict.fromkeys(w for w in re.findall(r'\w+', words) if w not in t and len(w) > 2))
    songs.append([source, path, title, who] + ([extra] if extra else []))


def composer(by):
    return None if NEVER.search(by) else next((n for n, rx in COMPOSERS.items() if re.search(rx, by)), None)


# 1. A small, hand-picked set of favourites. The composer is only in some of the file names
SKIP = re.compile(r'mariage|spring waltz|g minor bach|hungarian sonata|casa de papel|passacaglia')  # modern pieces or arrangements
WHO = {'twinkle': 'Mozart', 'arabesque': 'Debussy', 'canon in d': 'Pachelbel', 'carol of the bells': 'Traditional', 'bella ciao': 'Traditional', 'clair de lune': 'Debussy', 'sugar plum': 'Tchaikovsky',
       'swan lake': 'Tchaikovsky', 'waltz of the flowers': 'Tchaikovsky', 'bumblebee': 'Rimsky-Korsakov', 'elise': 'Beethoven', 'moonlight': 'Beethoven', 'pathetique': 'Beethoven', 'ode to joy': 'Beethoven',
       'gnossienne': 'Satie', 'gymnop': 'Satie', 'greensleeves': 'Traditional', 'happy birthday': 'Traditional', 'hungarian dance': 'Brahms', 'campanella': 'Liszt', 'liebestraum': 'Liszt', 'lacrimosa': 'Mozart',
       'nocturne': 'Chopin', 'k. 331': 'Mozart', 'k. 545': 'Mozart', 'bwv': 'J. S. Bach', 'waltz opus 64': 'Chopin', 'minuet in g': 'J. S. Bach', 'serenade': 'Schubert'}
FIX = {'Prlude': 'Prelude', 'Gymnopdie': 'Gymnopédie', 'Frdric': 'Frédéric', 'Lizst': 'Liszt', 'A MinorChopin': 'A Minor Chopin', 'Fur Elise': 'Für Elise', 'dAmour': "d'Amour"}
for f in json.loads((FOLDER / 'tree-library.json').read_text('utf-8'))['tree']:
    if not f['path'].endswith('.mxl'): continue
    title = re.sub(r'[_ ]+', ' ', f['path'][7:-4])
    for a, b in FIX.items(): title = title.replace(a, b)
    t = plain(title)
    who = next((w for k, w in WHO.items() if k in t), None) or composer(t)
    if who and not SKIP.search(t): add(0, f['path'], title, who)
    else: print('left out:', title)

# 2. Scores by composers who died before 1909
OTHER = re.compile(r'flute|fl[oö]te|violin|cello|viola\b|voice|soprano|\balto|tenor|\bbass\b|choir|satb|guitar|trumpet|horn|clarinet|oboe|recorder|sax|trombone|tuba|ukulele|bassoon|harmonica|organ\b|contrabass|trio sonata|test|untitled|hymn')
for r in csv.DictReader((FOLDER / 'manifest.csv').open(encoding='utf-8')):
    title, name = tidy(r['title']), tidy(r['song_name']).replace('NA', '')
    by = composer(plain(r['composer'])) or r['composer']
    if r['n_tracks'] != '1' or OTHER.search(plain(f"{title} {name} {r['tags']}")) or NEVER.search(plain(r['composer_raw'])): continue
    add(1, r['mid'].replace('./mid/', 'midi/'), title, by, name)

# 3. A larger set of piano scores, of which only the old ones are used
for s in sorted(json.loads((FOLDER / 'index.json').read_text('utf-8')), key=lambda s: -(s.get('v') or 0)):
    title, by = tidy(s['t']), plain(tidy(s.get('c')))
    t = plain(title)
    if not 4 <= (s.get('b') or 0) <= 400 or NEVER.search(by + ' ' + t) or 'untitled' in t: continue
    who = composer(by)
    if not who and TRAD.search(t) and UNKNOWN.search(by): who = 'Traditional'
    if who: add(2, f"scores/{s['i']}.mxl", title, who)

with open('songs.json', 'w', encoding='utf-8', newline='\n') as f:
    f.write('{"sources":%s,"songs":[\n' % json.dumps(SOURCES) + ',\n'.join(json.dumps(s, ensure_ascii=False, separators=(',', ':')) for s in songs) + '\n]}\n')
print(len(songs), collections.Counter(s[0] for s in songs), collections.Counter(s[3] for s in songs).most_common(60))
