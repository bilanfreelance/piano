# Рояль · Grand Piano

Концертний рояль у браузері. Під'єднай MIDI-клавіатуру, відкрий сторінку в Chrome або Edge і грай.

- 30 нот × 6 шарів сили удару (Salamander Grand Piano V3, Yamaha C5)
- педаль сустейну (CC64), ліва педаль (CC67), шум відпускання клавіш і педалі
- штучний зал, обмежувач гучності, клавіатура ноутбука як запасний варіант

## Звук

Семпли: **Salamander Grand Piano V3**, автор Alexander Holm, ліцензія
[Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/).
Джерело: https://archive.org/details/SalamanderGrandPianoV3 ,
розкладка від https://github.com/sfzinstruments/SalamanderGrandPiano .
Зміни: файли перетворено з FLAC в Opus, обрізано тишу на початку, хвости вкорочено до 7–12 секунд із плавним згасанням.
Пресет «Nexus Style Grand» грає на цих самих семплах Salamander з власною обробкою у браузері (еквалайзер, компресор, легкий хорус, більший зал); звуків плагіна Nexus у сайті немає.

### Інші пресети
- Splendid Grand Piano (Steinway), семпли Akai, суспільне надбання: https://github.com/sfzinstruments/SplendidGrandPiano
- Headroom Piano (Yamaha C3), Bengt Nilsson, CC BY 4.0: https://github.com/sfzinstruments/BengtNilsson.HeadroomPiano (мікрофон Decca)
- Wurlitzer EP200 і Yamaha CP80, Greg Sullivan, CC BY 3.0: https://github.com/sfzinstruments/GregSullivan.E-Pianos
Зміни: FLAC → Opus, обрізана тиша на початку, вкорочені хвости.

### Гітари, оркестр, перкусія (пресети в групах «Гітари», «Оркестр», «Духові й орган», «Перкусія»)
- Shinyguitar (архтоп-гітара: мікрофон і звукознімач), Emilyguitar (Epiphone), Meatbass (контрабас піцикато): Karoryfer Lecolds, грав і розклав D. Smolken, CC0 1.0:
  https://github.com/sfzinstruments/karoryfer.shinyguitar , https://github.com/sfzinstruments/karoryfer.emilyguitar , https://github.com/sfzinstruments/karoryfer.meatbass
- VS Chamber Orchestra 2 Community Edition (струнні, піцикато, валторна, флейта): Sam Gossner, Simon Dalzell, Elan Hickler, CC0 1.0: https://github.com/sgossner/VSCO-2-CE
- Versilian Community Sample Library (арфа, церковний орган, тенор-саксофон, клавесин, маримба, вібрафон, глокеншпіль, калімба, трубчасті дзвони): Versilian Studios, CC0 1.0: https://github.com/sgossner/VCSL . Орган записав Simon Dalzell (Ivy Audio).
Зміни: WAV → Opus, обрізана тиша на початку, вкорочені хвости, вирівняна гучність між нотами, для довгих нот (струнні, духові, орган) зроблені петлі з плавним переходом. Скрипт підготовки: tools/build_inst.py.

### Мелодії для навчання
Mutopia Project (https://www.mutopiaproject.org): ліцензія і хто набрав ноти вказані в songs/songs.json біля кожної. Файли CC BY-SA лишаються під тією ж ліцензією.

### Мої пісні
Список у songs/my-songs.json, статус кожного твору можна змінити в застосунку.
- Бах, BWV 999: Mutopia Project, набрав Jakob Bagterp, CC0. Перенесено з ре мінору (гітарна версія) в до мінор.
- Бетховен, Місячна соната, ч. 1: Mutopia Project, набрав Stewart Holmes, CC BY-SA 2.5.
- Шопен, вальс op. 34 № 2 і ноктюрн op. 55 № 1: First Editions of Fryderyk Chopin's Music, Copyright 2017-2021 The Fryderyk Chopin Institute (https://nifc.pl), https://chopinscores.org, https://github.com/pl-wnifc/humdrum-chopin-first-editions , ліцензія CC BY 4.0. Перетворено з Humdrum у MIDI.
- BWV 926, Фантазія-експромт і Прелюдія op. 28 № 4 взяті з бібліотеки Mutopia вище.

### Аудіо в ноти
Basic Pitch від Spotify, Apache 2.0 (vendor/BASIC-PITCH-LICENSE).
