/* [LAYER: UI] Canvas game loop, controls, and presentation state. */
(() => {
  'use strict';
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const overlay = document.getElementById('overlay');
  const startButton = document.getElementById('startButton');
  const statusText = document.getElementById('gameStatus');
  const statusDot = document.getElementById('statusDot');
  const scoreText = document.getElementById('score');
  const bestText = document.getElementById('best');
  const levelText = document.getElementById('level');
  const modeButton = document.getElementById('modeButton');
  const modeLabel = document.getElementById('modeLabel');
  const STORAGE_KEY = 'little-arcade-snake-best';
  const CELLS = 24;
  const SIZE = canvas.width / CELLS;
  const DIRECTIONS = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0], w: [0,-1], s: [0,1], a: [-1,0], d: [1,0] };
  let snakes, directions, queuedDirections, food, score, best, state, timer, lastTime = 0, accumulator = 0, touchStart = null, warpEdges = false, twoPlayers = false;
  let difficulty = 'calm', obstacles = [], dashReady = true;
  let powerUp = null, powerUntil = 0, shield = false, particles = [], frameTime = 0;
  const POWER_TYPES = [{id:'boost',label:'OVERDRIVE',color:'#ffbd59',icon:'⚡'}, {id:'shield',label:'SHIELD',color:'#8bffb5',icon:'✧'}, {id:'magnet',label:'SNACK MAGNET',color:'#c39bff',icon:'◎'}];
  try { best = Number(localStorage.getItem(STORAGE_KEY)) || 0; } catch (_) { best = 0; }
  bestText.textContent = format(best);

  const audioButton = document.getElementById('audioButton');
  let audioContext = null, masterGain = null, musicTimer = null, musicStep = 0, soundEnabled = true;
  const melody = [0,4,7,11,7,4,2,5,9,12,9,5,0,4,7,14,12,7,4,2,5,9,7,4];
  function ensureAudio() {
    if (!audioContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) { soundEnabled = false; return false; }
      audioContext = new AudioContextClass(); masterGain = audioContext.createGain();
      masterGain.gain.value = 0.22; masterGain.connect(audioContext.destination);
    }
    if (audioContext.state === 'suspended') audioContext.resume();
    return true;
  }
  function updatePowerStatus(text) { const el=document.getElementById('powerStatus'); if(el) el.textContent=text; }
  function occupied(x,y) { return snakes.some(snake=>snake.some(part=>part.x===x&&part.y===y)) || (food&&food.x===x&&food.y===y); }
  function spawnPowerUp() {
    if(twoPlayers||powerUp||Math.random()>.28)return;
    const type=POWER_TYPES[Math.floor(Math.random()*POWER_TYPES.length)]; let x,y,tries=0;
    do { x=Math.floor(Math.random()*CELLS); y=Math.floor(Math.random()*CELLS); tries++; } while(occupied(x,y)&&tries<100);
    if(!occupied(x,y))powerUp={...type,x,y,born:frameTime};
  }
  function burst(x,y,color,count=12) {
    for(let i=0;i<count;i++){const angle=Math.random()*Math.PI*2,speed=35+Math.random()*115;particles.push({x:(x+.5)*SIZE,y:(y+.5)*SIZE,vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,life:.35+Math.random()*.5,max:.85,color,size:2+Math.random()*3});}
  }
  function activatePower(type) {
    powerUp=null; powerUntil=performance.now()+6500;
    if(type.id==='shield')shield=true;
    updatePowerStatus(`${type.icon} ${type.label} ACTIVE`);
    burst(snakes[0][0].x,snakes[0][0].y,type.color,22);
    if(ensureAudio())note(783.99,.24,'triangle',.08,audioContext.currentTime);
  }
  function note(frequency, duration, type, volume, when) {
    if (!soundEnabled || !ensureAudio()) return;
    const oscillator = audioContext.createOscillator(), gain = audioContext.createGain();
    oscillator.type = type; oscillator.frequency.setValueAtTime(frequency, when);
    gain.gain.setValueAtTime(0.0001, when); gain.gain.exponentialRampToValueAtTime(volume, when + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    oscillator.connect(gain); gain.connect(masterGain); oscillator.start(when); oscillator.stop(when + duration + 0.02);
  }
  function playMusicStep() {
    if (!soundEnabled || state !== 'running' || !ensureAudio()) return;
    const now = audioContext.currentTime, step = musicStep++ % melody.length;
    const scale = [261.63,293.66,329.63,349.23,392,440,493.88,523.25,587.33,659.25,698.46,783.99,880,987.77,1046.5];
    note(scale[melody[step]], .19, 'triangle', .075, now);
    if (step % 4 === 0) note(scale[[0,4,7][Math.floor(step/4)%3]] / 2, .42, 'sine', .055, now);
    if (step % 2 === 0) note(90, .045, 'sine', .018, now);
  }
  function startMusic() { if (!soundEnabled) return; clearInterval(musicTimer); ensureAudio(); musicTimer = setInterval(playMusicStep, 210); playMusicStep(); }
  function stopMusic() { clearInterval(musicTimer); musicTimer = null; }
  function effect(kind) {
    if (!soundEnabled || !ensureAudio()) return;
    const now = audioContext.currentTime;
    if (kind === 'eat') { note(659.25,.11,'square',.12,now); note(987.77,.16,'triangle',.09,now+.075); }
    else if (kind === 'turn') note(440,.055,'sine',.025,now);
    else if (kind === 'over') { note(392,.18,'triangle',.1,now); note(329.63,.2,'triangle',.09,now+.16); note(261.63,.36,'triangle',.09,now+.34); }
  }
  audioButton.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    audioButton.setAttribute('aria-pressed', String(soundEnabled));
    audioButton.textContent = soundEnabled ? '♫ SOUND ON' : '♪ SOUND OFF';
    audioButton.setAttribute('aria-label', soundEnabled ? 'Mute music and sound' : 'Enable music and sound');
    if (soundEnabled && state === 'running') startMusic(); else { stopMusic(); if(soundEnabled) effect('turn'); }
  });
  function format(value) { return String(value).padStart(3, '0'); }
  function reset() {
    snakes = [[{x:8,y:12},{x:7,y:12},{x:6,y:12}]];
    directions = [{x:1,y:0}]; queuedDirections = [{x:1,y:0}];
    if (twoPlayers) { snakes.push([{x:15,y:12},{x:16,y:12},{x:17,y:12}]); directions.push({x:-1,y:0}); queuedDirections.push({x:-1,y:0}); }
    score = 0;
    powerUp = null; powerUntil = 0; shield = false; particles = []; dashReady = true; obstacles = [];
    const obstacleCount = difficulty === 'nightmare' ? 18 : difficulty === 'hazard' ? 12 : 0;
    for (let i=0;i<obstacleCount;i++) { let x,y,tries=0; do { x=Math.floor(Math.random()*CELLS); y=Math.floor(Math.random()*CELLS); tries++; } while ((snakes.some(s=>s.some(p=>Math.abs(p.x-x)+Math.abs(p.y-y)<4)) || (food&&food.x===x&&food.y===y) || obstacles.some(p=>p.x===x&&p.y===y))&&tries<100); if(tries<100)obstacles.push({x,y}); }
    updatePowerStatus('');
    scoreText.textContent = format(0); levelText.textContent = '01';
    placeFood(); draw();
  }
  function placeFood() {
    do { food = {x:Math.floor(Math.random()*CELLS),y:Math.floor(Math.random()*CELLS)}; }
    while (snakes.some(snake => snake.some(part => part.x === food.x && part.y === food.y)));
  }
  function start() {
    if (state === 'running') return;
    if (state !== 'paused') reset();
    state = 'running'; overlay.classList.add('hidden'); statusText.textContent = 'IN THE GROOVE'; statusDot.classList.add('active');
    startMusic();
    lastTime = 0; accumulator = 0; requestAnimationFrame(loop);
  }
  function pause() {
    if (state !== 'running') return;
    state = 'paused'; statusText.textContent = 'PAUSED'; statusDot.classList.remove('active'); stopMusic();
    showOverlay('Ⅱ','TAKE YOUR TIME','Paused.','Your snake is right where you left it.','Keep going');
  }
  function showOverlay(icon,kicker,title,copy,button) {
    document.getElementById('overlayIcon').textContent = icon;
    document.getElementById('overlayKicker').textContent = kicker;
    document.getElementById('overlayTitle').textContent = title;
    document.getElementById('overlayCopy').textContent = copy;
    startButton.firstChild.textContent = `${button} `;
    overlay.classList.remove('hidden');
  }
  function endGame() {
    state = 'over'; statusText.textContent = 'GAME OVER'; statusDot.classList.remove('active'); stopMusic(); effect('over');
    if (score > best) {
      best = score; bestText.textContent = format(best);
      try { localStorage.setItem(STORAGE_KEY, String(best)); } catch (_) {}
    }
    showOverlay('↻','NICE LITTLE RUN','Well played.','You scored '+format(score)+' points. Fancy another go?','Play again');
  }
  function tick() {
    if(powerUntil&&performance.now()>=powerUntil){powerUntil=0;shield=false;updatePowerStatus('');}
    const heads = snakes.map((snake,index)=>{directions[index]=queuedDirections[index];const head={x:snake[0].x+directions[index].x,y:snake[0].y+directions[index].y};if(warpEdges){head.x=(head.x+CELLS)%CELLS;head.y=(head.y+CELLS)%CELLS;}return head;});
    const eating = heads.some(head=>head.x===food.x&&head.y===food.y);
    const powerCollision=powerUp&&heads[0].x===powerUp.x&&heads[0].y===powerUp.y;
    if(powerCollision)activatePower(powerUp);
    if(powerUp&&!twoPlayers&&Math.random()<.012)burst(powerUp.x,powerUp.y,powerUp.color,1);
    const magnet=eating||(!twoPlayers&&powerUntil>performance.now()&&document.getElementById('powerStatus')?.textContent.includes('MAGNET')&&heads[0]&&Math.abs(heads[0].x-food.x)+Math.abs(heads[0].y-food.y)<=2);
    const collision = heads.some((head,index)=>head.x<0||head.x>=CELLS||head.y<0||head.y>=CELLS||obstacles.some(part=>part.x===head.x&&part.y===head.y)||snakes.some((snake,other)=>snake.slice(0,eating&&!magnet?-1:undefined).some(part=>part.x===head.x&&part.y===head.y))||heads.some((other,otherIndex)=>otherIndex!==index&&other.x===head.x&&other.y===head.y));
    if(collision&&!shield){endGame();return;} if(collision&&shield){shield=false;powerUntil=0;updatePowerStatus('');burst(heads[0].x,heads[0].y,'#8bffb5',24);}
    heads.forEach((head,index)=>snakes[index].unshift(head));
    if(eating||magnet){score++;effect('eat');burst(food.x,food.y,'#ff67df');scoreText.textContent=format(score);levelText.textContent=String(Math.floor(score/5)+1).padStart(2,'0');placeFood();if(!eating)snakes[0].pop();spawnPowerUp();}
    else snakes.forEach(snake=>snake.pop());
    draw();
  }
  function roundedRect(x,y,w,h,r) {
    ctx.beginPath();ctx.roundRect(x,y,w,h,r);
  }
  function draw() {
    const now=performance.now();frameTime=now;
    ctx.fillStyle='#080d19';ctx.fillRect(0,0,canvas.width,canvas.height);
    const glow=ctx.createRadialGradient(300,300,20,300,300,430);glow.addColorStop(0,'rgba(21,38,59,.46)');glow.addColorStop(1,'rgba(8,13,25,0)');ctx.fillStyle=glow;ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.strokeStyle='rgba(80,178,213,.10)';ctx.lineWidth=1;
    for(let i=0;i<=CELLS;i++){const p=i*SIZE+.5;ctx.beginPath();ctx.moveTo(p,0);ctx.lineTo(p,canvas.height);ctx.stroke();ctx.beginPath();ctx.moveTo(0,p);ctx.lineTo(canvas.width,p);ctx.stroke();}
    if(food){const x=(food.x+.5)*SIZE,y=(food.y+.5)*SIZE,r=SIZE*(.17+Math.sin(now/170)*.025);ctx.save();ctx.shadowColor='#ff4fd8';ctx.shadowBlur=25;ctx.fillStyle='rgba(255,79,216,.18)';ctx.beginPath();ctx.arc(x,y,SIZE*(.38+Math.sin(now/250)*.07),0,Math.PI*2);ctx.fill();ctx.fillStyle='#ff67df';ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();ctx.restore();}
    obstacles.forEach(part=>{ctx.save();ctx.shadowColor='#ff536b';ctx.shadowBlur=12;ctx.fillStyle='#792f49';roundedRect(part.x*SIZE+4,part.y*SIZE+4,SIZE-8,SIZE-8,5);ctx.fill();ctx.strokeStyle='#ff7185';ctx.stroke();ctx.restore();});
    if(powerUp){const x=(powerUp.x+.5)*SIZE,y=(powerUp.y+.5)*SIZE,bob=Math.sin(now/130)*2;ctx.save();ctx.translate(x,y+bob);ctx.rotate(now/900);ctx.shadowColor=powerUp.color;ctx.shadowBlur=22;ctx.strokeStyle=powerUp.color;ctx.lineWidth=2;ctx.beginPath();ctx.arc(0,0,8+Math.sin(now/100)*1.5,0,Math.PI*2);ctx.stroke();ctx.rotate(-now/900);ctx.fillStyle=powerUp.color;ctx.font='bold 16px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(powerUp.icon,0,0);ctx.restore();}
    if(!snakes)return;
    snakes.forEach((snake,player)=>snake.forEach((part,index)=>{const primary=player===0, hue=primary?188:320, inset=index===0?3.2:3.8, pulse=Math.sin(now/85-index*.65)*.7;ctx.save();ctx.shadowColor=primary?(shield?'#8bffb5':'#53f6ff'):'#ff67df';ctx.shadowBlur=index===0?24:12;ctx.fillStyle=index===0?(primary?'#c9ffff':'#ffe0f8'):`hsl(${hue-index*.2}, ${78-index*.35}%, ${62-index*.55}%)`;roundedRect(part.x*SIZE+inset,part.y*SIZE+inset,SIZE-inset*2,SIZE-inset*2,index===0?6:5);ctx.fill();if(index>0&&index%3===0){ctx.globalAlpha=.18;ctx.fillStyle='#fff';roundedRect(part.x*SIZE+inset+1,part.y*SIZE+inset+1,SIZE-inset*2-2,SIZE-inset*2-2,5);ctx.fill();}ctx.restore();
      if(index===0){ctx.fillStyle='#263727';let eyes;if(directions[player].x){eyes=[[part.x*SIZE+SIZE*.68,part.y*SIZE+SIZE*.34],[part.x*SIZE+SIZE*.68,part.y*SIZE+SIZE*.66]];}else{eyes=[[part.x*SIZE+SIZE*.34,part.y*SIZE+SIZE*.32],[part.x*SIZE+SIZE*.66,part.y*SIZE+SIZE*.32]];}eyes.forEach(([x,y])=>{ctx.beginPath();ctx.arc(x,y,1.8,0,Math.PI*2);ctx.fill();});}
    }));
    particles=particles.filter(p=>p.life>0);particles.forEach(p=>{const dt=1/60;p.life-=dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vx*=.98;p.vy*=.98;ctx.globalAlpha=Math.max(0,p.life/p.max);ctx.fillStyle=p.color;ctx.beginPath();ctx.arc(p.x,p.y,p.size,0,Math.PI*2);ctx.fill();});ctx.globalAlpha=1;
  }
  function loop(time) {
    if(state!=='running')return;
    if(!lastTime)lastTime=time;
    accumulator+=Math.min(time-lastTime,100);lastTime=time;
    const interval=Math.max(55,(difficulty==='rush'?115:difficulty==='nightmare'?100:145)-score*2.2)*(powerUntil>performance.now()&&document.getElementById('powerStatus')?.textContent.includes('OVERDRIVE')?.65:1);

    while(accumulator>=interval&&state==='running'){tick();accumulator-=interval;}
    if(state==='running')requestAnimationFrame(loop);
  }
  function changeDirection(key) {
    const next=DIRECTIONS[key];if(!next)return false;
    const player=twoPlayers&&['w','a','s','d'].includes(key.toLowerCase())?1:0, current=directions[player];
    if(next[0]!==-current.x||next[1]!==-current.y)queuedDirections[player]={x:next[0],y:next[1]};
    return true;
  }
  document.addEventListener('keydown',event=>{
    if(event.key==='Shift'&&state==='running'&&dashReady){dashReady=false;tick();setTimeout(()=>{dashReady=true;},3500);return;}
    if(changeDirection(event.key)){event.preventDefault();if(state==='ready'||state==='over')start();return;}
    if(event.code==='Space'){event.preventDefault();if(state==='running')pause();else if(state==='paused')start();else start();}
    if(event.key==='Escape'&&state==='running')pause();
  });
  startButton.addEventListener('click',start);
  modeButton.addEventListener('click',()=>{if(state==='running')return;warpEdges=!warpEdges;modeButton.setAttribute('aria-pressed',String(warpEdges));modeLabel.textContent=warpEdges?'ON · PORTALS ENABLED':'OFF · CLASSIC WALLS';});
  document.getElementById('difficulty').addEventListener('change',event=>{if(state==='running')return;difficulty=event.target.value;reset();});
  const playersButton=document.getElementById('playersButton');
  playersButton.addEventListener('click',()=>{if(state==='running')return;twoPlayers=!twoPlayers;playersButton.setAttribute('aria-pressed',String(twoPlayers));playersButton.textContent=twoPlayers?'2 SNAKES · ARROWS + WASD':'1 SNAKE · SOLO';reset();});
  canvas.addEventListener('touchstart',event=>{const t=event.changedTouches[0];touchStart={x:t.clientX,y:t.clientY};},{passive:true});
  canvas.addEventListener('touchend',event=>{if(!touchStart)return;const t=event.changedTouches[0],dx=t.clientX-touchStart.x,dy=t.clientY-touchStart.y;touchStart=null;if(Math.max(Math.abs(dx),Math.abs(dy))<18)return;const key=Math.abs(dx)>Math.abs(dy)?(dx>0?'ArrowRight':'ArrowLeft'):(dy>0?'ArrowDown':'ArrowUp');changeDirection(key);if(state==='ready'||state==='over')start();},{passive:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&state==='running')pause();});
  state='ready';reset();
  function animate(){draw();requestAnimationFrame(animate);}requestAnimationFrame(animate);
})();
