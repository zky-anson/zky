'use strict';

const DEBUG = new URLSearchParams(window.location.search).get('debug') === 'true';

const CFG = {
  W: 800, H: 1200,
  COLORS: {
    bg: '#0A0E27', player: '#00F0FF', playerBody: '#1A1F4E',
    playerGlow: '#00F0FF', hp: '#FF0055', shield: '#00FF88',
    bullet: '#00F0FF', enemyBullet: '#FF4488',
    enemyScout: '#FF8844', enemyFighter: '#FF4444', enemyKamikaze: '#FF0055',
    bossPhase1: '#9B59B6', bossPhase2: '#FF4444', bossPhase3: '#FFD700',
    powerupHp: '#00FF88', powerupShield: '#00BFFF', powerupBomb: '#FFD700',
    text: '#FFFFFF', warning: '#FF0055',
  },
  PLAYER: {
    SIZE: 32, SPEED: 8, FIRE_RATE: 150, MAX_HP: 100,
    INVINCIBLE: 800, SKILL_COOLDOWN: 8000, SKILL_DURATION: 1500,
  },
  BULLET: {
    PLAYER_SPEED: 14, ENEMY_SPEED: 6,
    MAX_PLAYER: 300, MAX_ENEMY: 400, LIFETIME: 3000,
    PLAYER_DAMAGE: 20,
  },
  SCORE: {
    BASE: 100, COMBO_BONUS: 0.1, MAX_MULT: 3, TIMEOUT: 2000, BOSS_BASE: 5000,
  },
};

function getDiff(w) {
  if (w <= 10) return 1.0 + (w / 10) * 0.5;
  if (w <= 30) return 1.5 + ((w - 10) / 20) * 1.0;
  return Math.min(2.5 + (w - 30) * 0.05, 5.0);
}

function rand(min, max) { return Math.random() * (max - min) + min; }
function randInt(min, max) { return Math.floor(rand(min, max + 1)); }
function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
function dist(a, b) { const dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx*dx + dy*dy); }
function circleHit(a, b) { return dist(a, b) < (a.r + b.r); }

const Input = {
  keys: {}, mouse: { x: 0, y: 0, down: false, active: false },
  init(canvas) {
    window.addEventListener('keydown', e => {
      const k = e.key.toLowerCase();
      this.keys[k] = true;
      if (['arrowup','arrowdown','arrowleft','arrowright',' '].includes(k)) e.preventDefault();
      if (k === 'escape' && window.Game) window.Game.togglePause();
      if (k === 'k' && window.Game && window.Game.player) window.Game.player.useSkill();
    });
    window.addEventListener('keyup', e => { this.keys[e.key.toLowerCase()] = false; });
    canvas.addEventListener('mousedown', e => { this.mouse.down = true; this.mouse.active = true; this._update(e, canvas); });
    canvas.addEventListener('mousemove', e => { if (this.mouse.down || this.mouse.active) this._update(e, canvas); });
    canvas.addEventListener('mouseup', () => { this.mouse.down = false; });
    canvas.addEventListener('mouseleave', () => { this.mouse.down = false; });
    canvas.addEventListener('touchstart', e => { e.preventDefault(); this.mouse.down = true; this.mouse.active = true; this._update(e.touches[0], canvas); }, { passive: false });
    canvas.addEventListener('touchmove', e => { e.preventDefault(); this._update(e.touches[0], canvas); }, { passive: false });
    canvas.addEventListener('touchend', e => { e.preventDefault(); this.mouse.down = false; }, { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
  },
  _update(e, canvas) {
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width, sy = canvas.height / rect.height;
    this.mouse.x = (e.clientX - rect.left) * sx;
    this.mouse.y = (e.clientY - rect.top) * sy;
  },
  isDown(k) { return !!this.keys[k]; },
};

const Storage = {
  KEY: 'plane_war_data',
  load() { try { return JSON.parse(localStorage.getItem(this.KEY)) || { highScore: 0 }; } catch { return { highScore: 0 }; } },
  save(d) { try { localStorage.setItem(this.KEY, JSON.stringify(d)); } catch {} },
  get highScore() { return this.load().highScore || 0; },
  setHighScore(s) { const d = this.load(); if (s > (d.highScore || 0)) { d.highScore = s; this.save(d); return true; } return false; },
};

const Audio = {
  ctx: null, enabled: true,
  init() { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { this.enabled = false; } },
  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); },
  play(type) {
    if (!this.enabled || !this.ctx) return;
    this.resume();
    const now = this.ctx.currentTime;
    const g = (f0, f1, d, w, v) => {
      const o = this.ctx.createOscillator(), gn = this.ctx.createGain();
      o.type = w; o.frequency.setValueAtTime(f0, now);
      o.frequency.exponentialRampToValueAtTime(Math.max(10, f1), now + d);
      gn.gain.setValueAtTime(v, now); gn.gain.exponentialRampToValueAtTime(0.001, now + d);
      o.connect(gn); gn.connect(this.ctx.destination);
      o.start(now); o.stop(now + d);
    };
    switch (type) {
      case 'shoot': g(800, 200, 0.05, 'square', 0.15); break;
      case 'hit': g(300, 100, 0.08, 'sawtooth', 0.2); break;
      case 'explode': g(200, 30, 0.3, 'sawtooth', 0.3); break;
      case 'bigExplode': g(150, 20, 0.8, 'sawtooth', 0.4); break;
      case 'powerup': g(400, 800, 0.15, 'sine', 0.25); break;
      case 'skill': g(200, 1000, 0.5, 'sine', 0.3); break;
      case 'boss_warn': g(100, 50, 1.0, 'square', 0.3); break;
      case 'boss_hit': g(80, 40, 0.2, 'sawtooth', 0.25); break;
      case 'gameover': g(300, 50, 1.5, 'sine', 0.3); break;
      case 'victory': g(523, 1047, 0.3, 'triangle', 0.3); setTimeout(() => g(659, 1319, 0.3, 'triangle', 0.3), 300); break;
      case 'click': g(600, 400, 0.05, 'sine', 0.15); break;
    }
  }
};

const Bg = {
  stars: [], nebulae: [],
  init(w, h) {
    this.stars = []; this.nebulae = [];
    for (let l = 0; l < 3; l++) {
      const count = [50, 30, 15][l], speed = [0.2, 0.5, 1.0][l], size = [1, 2, 3][l];
      for (let i = 0; i < count; i++) this.stars.push({ x: Math.random()*w, y: Math.random()*h, size, speed, layer: l, alpha: 0.3+Math.random()*0.7 });
    }
    for (let i = 0; i < 3; i++) this.nebulae.push({ x: Math.random()*w, y: Math.random()*h, radius: 150+Math.random()*200, color: ['#2D1B69','#1A1F4E','#4A148C'][i], speed: 0.1+Math.random()*0.1 });
  },
  update(dt, h) {
    for (const s of this.stars) { s.y += s.speed * dt * 60; if (s.y > h) { s.y = 0; s.x = Math.random()*800; } }
    for (const n of this.nebulae) { n.y += n.speed * dt * 60; if (n.y - n.radius > h) { n.y = -n.radius; n.x = Math.random()*800; } }
  },
  render(ctx, w, h) {
    const g = ctx.createRadialGradient(w/2, h/2, 0, w/2, h/2, Math.max(w, h));
    g.addColorStop(0, '#0D1033'); g.addColorStop(0.7, '#050814'); g.addColorStop(1, '#000000');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    for (const n of this.nebulae) {
      const ng = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.radius);
      ng.addColorStop(0, n.color + '40'); ng.addColorStop(1, 'transparent');
      ctx.fillStyle = ng; ctx.beginPath(); ctx.arc(n.x, n.y, n.radius, 0, Math.PI*2); ctx.fill();
    }
    for (const s of this.stars) { ctx.globalAlpha = s.alpha; ctx.fillStyle = '#FFFFFF'; ctx.fillRect(s.x, s.y, s.size, s.size); }
    ctx.globalAlpha = 1;
  },
};

const Particles = {
  list: [], max: 500,
  emit(x, y, cfg) {
    for (let i = 0; i < (cfg.count || 10); i++) {
      if (this.list.length >= this.max) break;
      const angle = cfg.angle !== undefined ? cfg.angle + (Math.random()-0.5)*cfg.spread : Math.random()*Math.PI*2;
      const spd = cfg.minSpeed + Math.random()*(cfg.maxSpeed-cfg.minSpeed);
      this.list.push({
        x: x + (Math.random()-0.5)*10, y: y + (Math.random()-0.5)*10,
        vx: Math.cos(angle)*spd, vy: Math.sin(angle)*spd,
        life: cfg.life||500, maxLife: cfg.life||500,
        color: cfg.colors[Math.floor(Math.random()*cfg.colors.length)],
        size: cfg.minSize + Math.random()*(cfg.maxSize-cfg.minSize),
      });
    }
  },
  explode(x, y, scale=1) {
    this.emit(x, y, { count: 30*scale, minSpeed:2*scale, maxSpeed:8*scale, minSize:2, maxSize:6*scale, life:300, colors:['#FFFFFF','#FFD700','#FF8800','#FF4400'] });
    setTimeout(() => this.emit(x, y, { count: 20*scale, minSpeed:1*scale, maxSpeed:4*scale, minSize:4, maxSize:12*scale, life:600, colors:['#FF8800','#FF4400','#880000'] }), 50);
  },
  update(dt) {
    for (let i = this.list.length-1; i >= 0; i--) {
      const p = this.list[i];
      p.x += p.vx; p.y += p.vy; p.vx *= 0.98; p.vy *= 0.98;
      p.life -= dt * 1000;
      if (p.life <= 0) this.list.splice(i, 1);
    }
  },
  render(ctx) {
    for (const p of this.list) {
      const a = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = a; ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size * a, 0, Math.PI*2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  },
  clear() { this.list = []; },
};

const Screen = {
  shakeTime: 0, shakeIntensity: 0, shakeX: 0, shakeY: 0, flashTime: 0, flashColor: '#FFFFFF',
  update(dt) {
    if (this.shakeTime > 0) { this.shakeTime -= dt*1000; this.shakeX = rand(-this.shakeIntensity, this.shakeIntensity); this.shakeY = rand(-this.shakeIntensity, this.shakeIntensity); }
    else { this.shakeX = 0; this.shakeY = 0; }
    if (this.flashTime > 0) this.flashTime -= dt*1000;
  },
  applyShake(ctx) { if (this.shakeTime > 0) ctx.translate(this.shakeX, this.shakeY); },
  renderFlash(ctx, w, h) { if (this.flashTime > 0) { ctx.globalAlpha = (this.flashTime/200)*0.6; ctx.fillStyle = this.flashColor; ctx.fillRect(0,0,w,h); ctx.globalAlpha = 1; } },
  shake(intensity=10, time=200) { this.shakeIntensity = intensity; this.shakeTime = time; },
  flash(color='#FFFFFF', time=200) { this.flashColor = color; this.flashTime = time; },
};

class Bullet {
  constructor(cfg) {
    this.x = cfg.x; this.y = cfg.y;
    this.vx = cfg.vx || 0; this.vy = cfg.vy || -8;
    this.damage = cfg.damage || 10;
    this.homing = cfg.homing || false;
    this.pierce = cfg.pierce || 0;
    this.life = cfg.life || CFG.BULLET.LIFETIME;
    this.color = cfg.color || CFG.COLORS.bullet;
    this.size = cfg.size || 4;
    this.isPlayer = cfg.isPlayer || false;
    this.trail = []; this.r = this.size; this.dead = false;
  }
  update(dt, game) {
    if (this.homing) {
      let target = null, minD = Infinity;
      for (const e of game.enemies) { const d = dist(this, e); if (d < minD) { minD = d; target = e; } }
      if (target) {
        const dx = target.x-this.x, dy = target.y-this.y, d = Math.sqrt(dx*dx+dy*dy);
        this.vx += (dx/d)*30*dt; this.vy += (dy/d)*30*dt;
        const sp = Math.sqrt(this.vx*this.vx+this.vy*this.vy), maxS = this.isPlayer ? CFG.BULLET.PLAYER_SPEED : CFG.BULLET.ENEMY_SPEED;
        if (sp > maxS) { this.vx=(this.vx/sp)*maxS; this.vy=(this.vy/sp)*maxS; }
      }
    }
    this.x += this.vx; this.y += this.vy;
    this.life -= dt*1000;
    this.trail.push({x:this.x, y:this.y});
    if (this.trail.length > 8) this.trail.shift();
    if (this.life<=0 || this.x<-20 || this.x>CFG.W+20 || this.y<-20 || this.y>CFG.H+20) this.dead = true;
  }
  render(ctx) {
    for (let i=0; i<this.trail.length; i++) {
      const a=(i/this.trail.length)*0.5, s=this.size*(i/this.trail.length);
      ctx.globalAlpha=a; ctx.fillStyle=this.color;
      ctx.beginPath(); ctx.arc(this.trail[i].x, this.trail[i].y, s, 0, Math.PI*2); ctx.fill();
    }
    ctx.globalAlpha=1; ctx.fillStyle=this.color; ctx.shadowColor=this.color; ctx.shadowBlur=8;
    ctx.beginPath(); ctx.arc(this.x, this.y, this.size, 0, Math.PI*2); ctx.fill();
    ctx.shadowBlur=0;
  }
}

class Player {
  constructor() {
    this.x = CFG.W/2; this.y = CFG.H-150;
    this.r = CFG.PLAYER.SIZE/2;
    this.hp = CFG.PLAYER.MAX_HP; this.maxHp = CFG.PLAYER.MAX_HP;
    this.shield = 0; this.maxShield = 100;
    this.fireTimer = 0; this.skillTimer = 0;
    this.skillActive = false; this.skillTime = 0;
    this.invincible = 0; this.visible = true;
    this.comboCount = 0; this.comboTimer = 0;
    this.bombCount = 1; this.damageFlash = 0; this.thrustFrame = 0;
  }
  update(dt, game) {
    const sp = CFG.PLAYER.SPEED * dt * 60;
    let dx=0, dy=0;
    if (Input.isDown('a')||Input.isDown('arrowleft')) dx-=1;
    if (Input.isDown('d')||Input.isDown('arrowright')) dx+=1;
    if (Input.isDown('w')||Input.isDown('arrowup')) dy-=1;
    if (Input.isDown('s')||Input.isDown('arrowdown')) dy+=1;
    if (Input.mouse.down) {
      const ddx=Input.mouse.x-this.x, ddy=Input.mouse.y-this.y, d=Math.sqrt(ddx*ddx+ddy*ddy);
      if (d>3) { dx=ddx/d; dy=ddy/d; }
    }
    if (dx||dy) { const d=Math.sqrt(dx*dx+dy*dy); this.x+=(dx/d)*sp; this.y+=(dy/d)*sp; }
    this.x = clamp(this.x, this.r, CFG.W-this.r);
    this.y = clamp(this.y, this.r+100, CFG.H-this.r);
    this.fireTimer += dt*1000;
    if (this.fireTimer >= CFG.PLAYER.FIRE_RATE) { this.fire(game); this.fireTimer = 0; }
    if (this.skillTimer > 0) this.skillTimer -= dt*1000;
    if (this.skillActive) { this.skillTime -= dt*1000; if (this.skillTime<=0) { this.skillActive=false; this.invincible=0; } }
    if (this.invincible > 0) { this.invincible -= dt*1000; this.visible = Math.floor(this.invincible/80)%2===0; }
    else this.visible = true;
    if (this.comboTimer > 0) { this.comboTimer -= dt*1000; if (this.comboTimer<=0) this.comboCount=0; }
    if (this.damageFlash > 0) this.damageFlash -= dt*1000;
    this.thrustFrame = (this.thrustFrame + dt*10) % 1000;
  }
  fire(game) {
    if (game.playerBullets.length >= CFG.BULLET.MAX_PLAYER) return;
    Audio.play('shoot');
    const w = game.waveManager.wave;
    const pat = w<=3?'single': w<=8?'double': w<=15?'triple':'spread';
    const by = this.y - this.r, dmg = CFG.BULLET.PLAYER_DAMAGE;
    if (pat==='single') {
      game.playerBullets.push(new Bullet({x:this.x,y:by,vx:0,vy:-CFG.BULLET.PLAYER_SPEED,damage:dmg,color:CFG.COLORS.bullet,size:5,isPlayer:true}));
    } else if (pat==='double') {
      for (const ox of [-12,12]) game.playerBullets.push(new Bullet({x:this.x+ox,y:by,vx:0,vy:-CFG.BULLET.PLAYER_SPEED,damage:dmg,color:CFG.COLORS.bullet,size:5,isPlayer:true}));
    } else if (pat==='triple') {
      for (let i=-1;i<=1;i++) game.playerBullets.push(new Bullet({x:this.x,y:by,vx:i*2,vy:-CFG.BULLET.PLAYER_SPEED,damage:dmg,color:CFG.COLORS.bullet,size:5,isPlayer:true}));
    } else {
      for (let i=0;i<5;i++) {
        const a = -Math.PI/2 + (i-2)*0.15;
        game.playerBullets.push(new Bullet({x:this.x,y:by,vx:Math.cos(a)*CFG.BULLET.PLAYER_SPEED,vy:Math.sin(a)*CFG.BULLET.PLAYER_SPEED,damage:dmg,color:'#FFD700',size:4,isPlayer:true}));
      }
    }
  }
  useSkill() {
    if (this.skillTimer>0 || this.skillActive) return;
    this.skillActive=true; this.skillTime=CFG.PLAYER.SKILL_DURATION;
    this.invincible=CFG.PLAYER.SKILL_DURATION; this.skillTimer=CFG.PLAYER.SKILL_COOLDOWN;
    Screen.shake(15,150); Audio.play('skill');
    Particles.emit(this.x,this.y,{count:30,minSpeed:4,maxSpeed:10,minSize:3,maxSize:8,life:400,colors:['#00F0FF','#FFFFFF','#FFD700']});
  }
  takeDamage(dmg) {
    if (this.invincible>0 || this.skillActive) return false;
    if (this.shield>0) { this.shield-=dmg; if (this.shield<0){ this.hp+=this.shield; this.shield=0;} }
    else this.hp-=dmg;
    this.damageFlash=200; this.invincible=CFG.PLAYER.INVINCIBLE; this.comboCount=0;
    Screen.shake(8,100); Screen.flash('#FF0055',150); Audio.play('hit');
    if (this.hp<=0) { this.hp=0; return true; }
    return false;
  }
  useBomb(game) {
    if (this.bombCount<=0) return;
    this.bombCount--; Screen.flash('#FFFFFF',400); Screen.shake(20,300); Audio.play('bigExplode');
    for (const e of game.enemies) { Particles.explode(e.x,e.y,1.5); game.addScore(Math.floor(e.score*0.5)); }
    game.enemies=[];
    for (const b of game.enemyBullets) b.dead=true;
    if (game.boss) game.boss.hp-=200;
  }
  render(ctx) {
    if (!this.visible) return;
    ctx.save(); ctx.translate(this.x, this.y);
    const s = CFG.PLAYER.SIZE, f = this.thrustFrame;
    const fl = 12 + Math.sin(f*0.5)*6;
    const fg = ctx.createLinearGradient(0, s*0.4, 0, s*0.4+fl);
    fg.addColorStop(0,'#00F0FF'); fg.addColorStop(0.4,'#FFD700'); fg.addColorStop(1,'transparent');
    ctx.fillStyle=fg; ctx.beginPath(); ctx.moveTo(-6,s*0.4); ctx.lineTo(0,s*0.4+fl); ctx.lineTo(6,s*0.4); ctx.closePath(); ctx.fill();
    if (this.skillActive) { ctx.globalAlpha=0.4+Math.sin(f*0.3)*0.2; ctx.strokeStyle=CFG.COLORS.playerGlow; ctx.lineWidth=4; ctx.shadowColor=CFG.COLORS.playerGlow; ctx.shadowBlur=20; }
    else { ctx.strokeStyle=CFG.COLORS.player; ctx.lineWidth=2; ctx.shadowColor=CFG.COLORS.playerGlow; ctx.shadowBlur=15; }
    ctx.fillStyle = this.damageFlash>0 ? '#FFFFFF' : CFG.COLORS.playerBody;
    ctx.beginPath();
    ctx.moveTo(0,-s*0.5); ctx.lineTo(-s*0.7,s*0.4); ctx.lineTo(-s*0.25,s*0.25);
    ctx.lineTo(s*0.25,s*0.25); ctx.lineTo(s*0.7,s*0.4); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.globalAlpha=1; ctx.shadowBlur=0;
    ctx.fillStyle=CFG.COLORS.player; ctx.beginPath(); ctx.ellipse(0,-s*0.15,s*0.15,s*0.25,0,0,Math.PI*2); ctx.fill();
    if (this.shield>0) {
      ctx.globalAlpha=0.3+Math.sin(f*0.2)*0.2; ctx.strokeStyle=CFG.COLORS.shield; ctx.lineWidth=3; ctx.shadowColor=CFG.COLORS.shield; ctx.shadowBlur=15;
      ctx.beginPath(); ctx.arc(0,0,s*0.9,0,Math.PI*2); ctx.stroke(); ctx.globalAlpha=1; ctx.shadowBlur=0;
    }
    ctx.restore();
  }
}

class Enemy {
  constructor(type, x, y, wave) {
    this.type=type; this.x=x; this.y=y; this.wave=wave;
    this.dead=false; this.hitFlash=0;
    const diff = getDiff(wave);
    switch(type) {
      case 'scout':
        this.r=16; this.hp=60*diff; this.maxHp=this.hp;
        this.vx=rand(-1,1); this.vy=rand(1.5,2.5);
        this.score=Math.floor(80*diff);
        this.fireTimer=rand(1000,2000); this.fireInterval=rand(1500,2500);
        this.color=CFG.COLORS.enemyScout;
        this.pattern=Math.random()<0.5?'sine':'straight';
        this.sineAmp=rand(30,60); this.sineFreq=rand(0.02,0.04); this.startX=x;
        break;
      case 'fighter':
        this.r=22; this.hp=120*diff; this.maxHp=this.hp;
        this.vx=0; this.vy=rand(1,1.8);
        this.score=Math.floor(150*diff);
        this.fireTimer=rand(500,1000); this.fireInterval=Math.max(300,1200-wave*15);
        this.color=CFG.COLORS.enemyFighter; this.pattern='chase';
        break;
      case 'kamikaze':
        this.r=14; this.hp=30*diff; this.maxHp=this.hp;
        this.vx=0; this.vy=rand(3,4.5);
        this.score=Math.floor(60*diff);
        this.fireTimer=999999; this.fireInterval=999999;
        this.color=CFG.COLORS.enemyKamikaze; this.pattern='dive';
        break;
    }
  }
  update(dt, game) {
    if (this.hitFlash>0) this.hitFlash-=dt*1000;
    if (this.pattern==='sine') { this.x=this.startX+Math.sin(this.y*this.sineFreq)*this.sineAmp; this.y+=this.vy*dt*60; }
    else if (this.pattern==='chase' && game.player && game.player.hp>0) {
      const dx=game.player.x-this.x, dy=game.player.y-this.y, d=Math.sqrt(dx*dx+dy*dy);
      this.vx+=(dx/d)*1.5*dt*60; this.vy+=(dy/d)*0.5*dt*60+0.3;
      const sp=Math.sqrt(this.vx*this.vx+this.vy*this.vy);
      if (sp>3){this.vx=(this.vx/sp)*3;this.vy=(this.vy/sp)*3;}
      this.x+=this.vx*dt*60; this.y+=this.vy*dt*60;
    } else if (this.pattern==='dive' && game.player && game.player.hp>0) {
      this.vx=(game.player.x>this.x?1:-1)*3;
      this.y+=this.vy*dt*60; this.x+=this.vx*dt*60;
    } else { this.x+=this.vx*dt*60; this.y+=this.vy*dt*60; }
    if (this.y>CFG.H+50 || this.x<-50 || this.x>CFG.W+50) this.dead=true;
    if (this.fireTimer<999999) {
      this.fireTimer-=dt*1000;
      if (this.fireTimer<=0 && game.player && game.player.hp>0) { this.fire(game); this.fireTimer=this.fireInterval; }
    }
  }
  fire(game) {
    const p=game.player; if(!p) return;
    const ba=Math.atan2(p.y-this.y,p.x-this.x);
    const sp=CFG.BULLET.ENEMY_SPEED+this.wave*0.05;
    if(this.type==='fighter'){
      for(let i=-1;i<=1;i++){
        const a=ba+i*0.15;
        game.enemyBullets.push(new Bullet({x:this.x,y:this.y+this.r,vx:Math.cos(a)*sp,vy:Math.sin(a)*sp,damage:10,color:CFG.COLORS.enemyBullet,size:5,isPlayer:false}));
      }
    } else {
      game.enemyBullets.push(new Bullet({x:this.x,y:this.y+this.r,vx:Math.cos(ba)*sp,vy:Math.sin(ba)*sp,damage:8,color:CFG.COLORS.enemyBullet,size:4,isPlayer:false}));
    }
  }
  takeDamage(dmg) { this.hp-=dmg; this.hitFlash=100; if(this.hp<=0){this.dead=true;return true;} return false; }
  render(ctx) {
    ctx.save(); ctx.translate(this.x,this.y);
    const r=this.r; ctx.shadowColor=this.color; ctx.shadowBlur=10;
    ctx.fillStyle=this.hitFlash>0?'#FFFFFF':this.color;
    ctx.strokeStyle='#FFFFFF'; ctx.lineWidth=1.5;
    if(this.type==='scout'){
      ctx.beginPath();
      ctx.moveTo(0,r);ctx.lineTo(-r*0.8,-r*0.5);ctx.lineTo(-r*0.3,-r*0.8);ctx.lineTo(r*0.3,-r*0.8);ctx.lineTo(r*0.8,-r*0.5);ctx.closePath();
      ctx.fill();ctx.stroke();
    } else if(this.type==='fighter'){
      ctx.beginPath();
      ctx.moveTo(0,r);ctx.lineTo(-r,-r*0.3);ctx.lineTo(-r*0.6,-r);ctx.lineTo(r*0.6,-r);ctx.lineTo(r,-r*0.3);ctx.closePath();
      ctx.fill();ctx.stroke();
      ctx.fillStyle='#FFFFFF'; ctx.beginPath(); ctx.arc(0,0,r*0.3,0,Math.PI*2); ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(0,0,r,0,Math.PI*2); ctx.fill(); ctx.stroke();
      for(let i=0;i<6;i++){
        const a=(Math.PI*2/6)*i+(Date.now()/200);
        ctx.beginPath(); ctx.moveTo(Math.cos(a)*r,Math.sin(a)*r); ctx.lineTo(Math.cos(a)*r*1.6,Math.sin(a)*r*1.6); ctx.lineWidth=2; ctx.stroke();
      }
    }
    ctx.shadowBlur=0;
    if(this.hp<this.maxHp){
      const bw=r*2,hr=this.hp/this.maxHp;
      ctx.fillStyle='rgba(255,0,0,0.5)'; ctx.fillRect(-r,-r-10,bw,3);
      ctx.fillStyle='#FF0055'; ctx.fillRect(-r,-r-10,bw*hr,3);
    }
    ctx.restore();
  }
}

class Boss {
  constructor(wave) {
    this.x=CFG.W/2; this.y=-100; this.targetY=180; this.r=60; this.wave=wave;
    this.phase=0; this.dead=false; this.entering=true; this.hitFlash=0;
    this.patternTimer=0; this.currentPattern=0;
    this.specialTimer=0; this.specialActive=false; this.warningTime=0;
    this.score=Math.floor(3000+wave*500);
    this.bulletCount=Math.min(12+Math.floor(wave/5)*2,32);
    const diff=getDiff(wave);
    this.maxHp=(1500+Math.floor(wave/5)*800)*diff;
    this.hp=this.maxHp;
  }
  update(dt, game) {
    if (this.entering) {
      this.y += (this.targetY-this.y)*dt*2;
      if (Math.abs(this.y-this.targetY)<5) { this.y=this.targetY; this.entering=false; Audio.play('boss_warn'); Screen.flash('#FF0055',300); game.showBossWarning(); }
      return;
    }
    if (this.hitFlash>0) this.hitFlash-=dt*1000;
    this.patternTimer+=dt*1000;
    const hpR=this.hp/this.maxHp;
    let np=0;
    if (hpR<0.25) np=3; else if (hpR<0.5) np=2; else if (hpR<0.75) np=1;
    if (np>this.phase) {
      this.phase=np; Screen.flash('#FFFFFF',400); Screen.shake(15,200); game.showPhaseWarning(this.phase);
      if (this.phase===2) { this.warningTime=1500; this.specialActive=true; this.specialTimer=3000; this.specialType='blackhole'; }
      if (this.phase===3) { this.warningTime=1500; this.specialActive=true; this.specialTimer=3000; this.specialType='meteor'; }
    }
    if (this.specialActive) {
      this.specialTimer-=dt*1000;
      if (this.warningTime>0) { this.warningTime-=dt*1000; if (this.warningTime<=0) this.executeSpecial(game); }
      if (this.specialTimer<=0) this.specialActive=false;
    }
    if (this.patternTimer>=2500) { this.patternTimer=0; this.firePattern(game); this.currentPattern=(this.currentPattern+1)%(3+this.phase); }
    this.x = CFG.W/2 + Math.sin(Date.now()/1000)*150;
  }
  executeSpecial(game) {
    if(this.specialType==='blackhole'){
      for(let i=0;i<this.bulletCount*2;i++){
        const a=Math.random()*Math.PI*2;
        game.enemyBullets.push(new Bullet({x:this.x,y:this.y,vx:Math.cos(a)*3,vy:Math.sin(a)*3,damage:12,color:'#FFD700',size:5,isPlayer:false}));
      }
    } else if(this.specialType==='meteor'){
      for(let i=0;i<8;i++){
        game.enemyBullets.push(new Bullet({x:rand(50,CFG.W-50),y:-20,vx:0,vy:8,damage:20,color:'#FF0055',size:8,isPlayer:false}));
      }
    }
  }
  firePattern(game) {
    const phase=this.phase;
    const types=['radial','spiral','aimed','cross'];
    const type=types[this.currentPattern%types.length];
    const colors=[CFG.COLORS.bossPhase1,CFG.COLORS.bossPhase2,CFG.COLORS.bossPhase3,'#FFFFFF'];
    const color=colors[Math.min(phase,3)];
    const sp=CFG.BULLET.ENEMY_SPEED+phase*0.5;
    const count=Math.min(this.bulletCount+phase*4,36);
    if(type==='radial'){
      for(let i=0;i<count;i++){
        const a=(Math.PI*2/count)*i;
        game.enemyBullets.push(new Bullet({x:this.x,y:this.y,vx:Math.cos(a)*sp,vy:Math.sin(a)*sp,damage:10,color,size:5,isPlayer:false}));
      }
    } else if(type==='spiral'){
      const t=Date.now()/300;
      for(let i=0;i<count;i++){
        const a=(Math.PI*2/count)*i+t;
        game.enemyBullets.push(new Bullet({x:this.x,y:this.y,vx:Math.cos(a)*sp,vy:Math.sin(a)*sp,damage:10,color,size:5,isPlayer:false}));
      }
    } else if(type==='aimed' && game.player){
      const ba=Math.atan2(game.player.y-this.y,game.player.x-this.x);
      const sp2=Math.min(count,9);
      for(let i=0;i<sp2;i++){
        const o=(i-(sp2-1)/2)*(0.4/sp2), a=ba+o;
        game.enemyBullets.push(new Bullet({x:this.x,y:this.y+30,vx:Math.cos(a)*sp*1.3,vy:Math.sin(a)*sp*1.3,damage:12,color,size:6,isPlayer:false}));
      }
    } else {
      for(let i=0;i<count;i++){
        const a1=(Math.PI/count)*i;
        game.enemyBullets.push(new Bullet({x:this.x,y:this.y,vx:Math.cos(a1)*sp,vy:Math.sin(a1)*sp,damage:10,color,size:5,isPlayer:false}));
        const a2=Math.PI+(Math.PI/count)*i;
        game.enemyBullets.push(new Bullet({x:this.x,y:this.y,vx:Math.cos(a2)*sp,vy:Math.sin(a2)*sp,damage:10,color,size:5,isPlayer:false}));
      }
    }
  }
  takeDamage(dmg) { this.hp-=dmg; this.hitFlash=100; Audio.play('boss_hit'); if(this.hp<=0){this.dead=true;return true;} return false; }
  render(ctx) {
    ctx.save(); ctx.translate(this.x,this.y);
    const pc=[{body:'#2D1B69',accent:'#9B59B6',glow:'#E74C3C'},{body:'#8B0000',accent:'#FF4444',glow:'#FFD700'},{body:'#1A1A2E',accent:'#FFD700',glow:'#FF0055'},{body:'#000000',accent:'#FF0055',glow:'#FFFFFF'}];
    const c=pc[Math.min(this.phase,3)], r=this.r;
    ctx.fillStyle=this.hitFlash>0?'#FFFFFF':c.body; ctx.strokeStyle=c.accent; ctx.lineWidth=3; ctx.shadowColor=c.glow; ctx.shadowBlur=25;
    ctx.beginPath();
    ctx.moveTo(0,-r);ctx.lineTo(-r*0.6,-r*0.3);ctx.lineTo(-r*0.8,r*0.3);ctx.lineTo(-r*0.5,r*0.8);
    ctx.lineTo(0,r);ctx.lineTo(r*0.5,r*0.8);ctx.lineTo(r*0.8,r*0.3);ctx.lineTo(r*0.6,-r*0.3);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    for(const side of [-1,1]){
      ctx.fillStyle=c.accent; ctx.fillRect(side*r*1.1-10,-10,20,40);
      ctx.fillStyle=c.glow; ctx.beginPath(); ctx.arc(side*r*1.1,-10,12,0,Math.PI*2); ctx.fill();
    }
    ctx.shadowBlur=30+Math.sin(Date.now()/100)*10;
    ctx.fillStyle=this.phase>=2?'#FFFFFF':c.glow;
    ctx.beginPath(); ctx.arc(0,r*0.15,18,0,Math.PI*2); ctx.fill();
    if(this.phase>=3){ ctx.strokeStyle='#FFFFFF'; ctx.lineWidth=2; ctx.beginPath(); ctx.arc(0,r*0.15,25,0,Math.PI*2); ctx.stroke(); }
    ctx.shadowBlur=0; ctx.restore();
  }
}

class Powerup {
  constructor(type,x,y) {
    this.type=type; this.x=x; this.y=y; this.vy=-1; this.r=16; this.dead=false;
    this.life=12000; this.bobPhase=Math.random()*Math.PI*2;
    switch(type){ case'hp':this.color=CFG.COLORS.powerupHp;this.value=30;break;
      case'shield':this.color=CFG.COLORS.powerupShield;this.value=50;break;
      case'bomb':this.color=CFG.COLORS.powerupBomb;this.value=1;break; }
  }
  update(dt,game) {
    this.y+=this.vy*dt*60; this.x+=Math.sin(this.bobPhase+Date.now()/200)*0.5;
    this.life-=dt*1000;
    if(this.y>CFG.H+30||this.life<=0) this.dead=true;
    if(game.player && circleHit(this,game.player)){ this.apply(game); this.dead=true; }
  }
  apply(game) {
    const p=game.player;
    if(this.type==='hp'){ p.hp=Math.min(p.maxHp,p.hp+this.value); game.floatingText(this.x,this.y,'+HP',this.color); }
    else if(this.type==='shield'){ p.shield=Math.min(p.maxShield,p.shield+this.value); game.floatingText(this.x,this.y,'+护盾',this.color); }
    else { p.bombCount+=this.value; game.floatingText(this.x,this.y,'+炸弹',this.color); }
    Audio.play('powerup');
    Particles.emit(this.x,this.y,{count:15,minSpeed:1,maxSpeed:4,minSize:2,maxSize:5,life:300,colors:[this.color,'#FFFFFF']});
  }
  render(ctx) {
    ctx.save(); ctx.translate(this.x,this.y);
    const pulse=1+Math.sin(Date.now()/200)*0.1; ctx.scale(pulse,pulse);
    ctx.shadowColor=this.color; ctx.shadowBlur=15; ctx.fillStyle=this.color;
    ctx.strokeStyle='#FFFFFF'; ctx.lineWidth=2;
    if(this.type==='hp'){
      ctx.beginPath();
      ctx.moveTo(0,-12);ctx.lineTo(4,-4);ctx.lineTo(12,-4);ctx.lineTo(12,4);ctx.lineTo(4,4);
      ctx.lineTo(0,12);ctx.lineTo(-4,4);ctx.lineTo(-12,4);ctx.lineTo(-12,-4);ctx.lineTo(-4,-4);
      ctx.closePath();ctx.fill();ctx.stroke();
    } else if(this.type==='shield'){
      ctx.beginPath();
      for(let i=0;i<6;i++){const a=(Math.PI/3)*i-Math.PI/2;const px=Math.cos(a)*14,py=Math.sin(a)*14;if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);}
      ctx.closePath();ctx.fill();ctx.stroke();
    } else {
      ctx.beginPath();
      for(let i=0;i<5;i++){const a=(Math.PI*2/5)*i-Math.PI/2,a2=a+Math.PI/5;ctx.lineTo(Math.cos(a)*14,Math.sin(a)*14);ctx.lineTo(Math.cos(a2)*6,Math.sin(a2)*6);}
      ctx.closePath();ctx.fill();ctx.stroke();
    }
    ctx.shadowBlur=0; ctx.restore();
  }
}

class WaveManager {
  constructor() { this.wave=0; this.inWave=false; this.waveTimer=0; this.spawnTimer=0; this.enemiesInWave=0; this.enemiesSpawned=0; this.waveInterval=2000; this.isBossWave=false; }
  startWave(wave) {
    this.wave=wave; this.inWave=true; this.isBossWave=wave%5===0; this.waveTimer=0; this.spawnTimer=800;
    if(this.isBossWave){ this.enemiesInWave=0; this.enemiesSpawned=0; }
    else { this.enemiesInWave=Math.floor(5+wave*0.8); this.enemiesSpawned=0; }
  }
  update(dt,game) {
    if(!this.inWave){
      this.waveTimer+=dt*1000;
      if(this.waveTimer>=this.waveInterval){ this.startWave(this.wave+1); }
      return;
    }
    if(this.isBossWave){
      if(!game.boss && this.wave===game.bossWave){
        this.inWave=false; this.waveTimer=0;
      }
      return;
    }
    this.spawnTimer+=dt*1000;
    const si=Math.max(400,800-this.wave*15);
    if(DEBUG && this.spawnTimer>0 && this.spawnTimer<si+100){
      console.log('WaveManager:', 'wave', this.wave, 'spawnTimer', this.spawnTimer, 'si', si, 'spawned', this.enemiesSpawned, 'inWave', this.enemiesInWave);
    }
    if(this.spawnTimer>=si && this.enemiesSpawned<this.enemiesInWave){
      this.spawnEnemy(game);
      this.spawnTimer=0;
    }
    if(this.enemiesSpawned>=this.enemiesInWave && game.enemies.length===0){
      this.inWave=false; this.waveTimer=0;
      if((this.wave+1)%5===0){ game.spawnBoss(this.wave+1); game.bossWave=this.wave+1; }
    }
  }
  spawnEnemy(game) {
    const r=Math.random(), kc=Math.min(this.wave*0.03,0.3), fc=0.2+this.wave*0.02;
    let type;
    if(r<kc) type='kamikaze'; else if(r<kc+fc) type='fighter'; else type='scout';
    const enemy = new Enemy(type,rand(60,CFG.W-60),-30,this.wave);
    game.enemies.push(enemy);
    this.enemiesSpawned++;
    if(DEBUG) console.log('Spawned enemy:', type, 'wave:', this.wave, 'total:', game.enemies.length);
  }
}

const Game = {
  canvas: null, ctx: null, wrapper: null,
  state: 'MENU',
  lastTime: 0, running: false,
  player: null, enemies: [], playerBullets: [], enemyBullets: [], powerups: [],
  boss: null, bossWave: 0,
  score: 0, hiScore: 0,
  waveManager: null,
  floatingTexts: [],
  warnings: [],
  stateFlags: { BOSS_WARN: false, PHASE_WARN: false, WAVE_WARN: false },
  scale: { x: 1, y: 1 },

  init() {
    this.canvas = document.getElementById('game-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.wrapper = document.getElementById('game-wrapper');
    this.canvas.width = CFG.W; this.canvas.height = CFG.H;
    Audio.init(); Input.init(this.canvas);
    Bg.init(CFG.W, CFG.H);
    this.waveManager = new WaveManager();
    this.hiScore = Storage.hiScore;
    this.bindEvents();
    this.resize();
    document.getElementById('high-score').textContent = this.hiScore;
    window.Game = this;
    requestAnimationFrame(this.loop.bind(this));
  },
  bindEvents() {
    window.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'PLAYING') this.pause();
    });
    document.getElementById('bomb-btn').addEventListener('click', () => {
      if (this.state === 'PLAYING' && this.player) this.player.useBomb(this);
    });
    document.getElementById('skill-btn').addEventListener('click', () => {
      if (this.state === 'PLAYING' && this.player) this.player.useSkill();
    });
  },
  resize() {
    const vw = window.innerWidth, vh = window.innerHeight;
    const scaleX = vw / CFG.W, scaleY = vh / CFG.H;
    const s = Math.min(scaleX, scaleY) * 0.95;
    this.wrapper.style.transform = `scale(${s})`;
    this.scale.x = s; this.scale.y = s;
  },
  startGame() {
    this.state = 'PLAYING';
    this.player = new Player();
    this.enemies = []; this.playerBullets = []; this.enemyBullets = []; this.powerups = [];
    this.boss = null; this.bossWave = 0;
    this.score = 0;
    this.floatingTexts = []; this.warnings = [];
    Particles.clear();
    this.waveManager = new WaveManager();
    this.waveManager.startWave(1);
    this.hideMenu(); this.hideResult();
    document.getElementById('hud').style.display = 'block';
  },
  pause() {
    if (this.state !== 'PLAYING') return;
    this.state = 'PAUSED';
    const el = document.getElementById('pause-overlay');
    el.classList.remove('hidden');
    el.style.display = 'flex';
  },
  resume() {
    if (this.state !== 'PAUSED') return;
    this.state = 'PLAYING';
    const el = document.getElementById('pause-overlay');
    el.classList.add('hidden');
    el.style.display = 'none';
  },
  togglePause() { if (this.state === 'PLAYING') this.pause(); else if (this.state === 'PAUSED') this.resume(); },
  gameOver(victory=false) {
    this.state = 'GAMEOVER';
    this.running = false;
    const newHi = Storage.setHighScore(this.score);
    this.hiScore = Storage.hiScore;
    Audio.play(victory ? 'victory' : 'gameover');
    setTimeout(() => {
      document.getElementById('result-title').textContent = victory ? '胜利！' : '任务失败';
      document.getElementById('result-score').textContent = this.score;
      document.getElementById('result-wave').textContent = this.waveManager.wave;
      document.getElementById('result-hiscore').textContent = this.hiScore;
      document.getElementById('result-newrecord').style.display = newHi ? 'block' : 'none';
      const el = document.getElementById('result-overlay');
      el.classList.remove('hidden');
      el.style.display = 'flex';
      document.getElementById('hud').style.display = 'none';
    }, victory ? 2000 : 1500);
    if (victory) { this.showVictoryEffects(); }
  },
  showVictoryEffects() {
    for (let i = 0; i < 3; i++) {
      setTimeout(() => {
        for (let j = 0; j < 30; j++) {
          this.floatingTexts.push({
            x: rand(100, CFG.W-100), y: rand(200, CFG.H-300),
            text: ['★','★','★','+10000'][j%4],
            color: ['#FFD700','#FFFFFF','#00F0FF'][j%3],
            life: 1500, maxLife: 1500, vy: -1, size: 28,
          });
        }
      }, i * 300);
    }
  },
  hideMenu() {
    const el = document.getElementById('menu-overlay');
    el.classList.add('hidden');
    el.style.display = 'none';
  },
  hideResult() {
    const el = document.getElementById('result-overlay');
    el.classList.add('hidden');
    el.style.display = 'none';
  },
  showBossWarning() {
    this.warnings.push({ type: 'BOSS', text: '⚠ BOSS 来袭 ⚠', life: 2000, maxLife: 2000 });
  },
  showPhaseWarning(phase) {
    const msgs = ['第一阶段','进入狂暴模式','终极形态','FINAL PHASE'];
    this.warnings.push({ type: 'PHASE', text: msgs[Math.min(phase,3)], life: 1500, maxLife: 1500 });
  },
  spawnBoss(wave) { this.boss = new Boss(wave); },
  addScore(s) {
    let mult = 1 + Math.min(this.player.comboCount * CFG.SCORE.COMBO_BONUS, CFG.SCORE.MAX_MULT - 1);
    const finalS = Math.floor(s * mult);
    this.score += finalS;
    this.player.comboCount++;
    this.player.comboTimer = CFG.SCORE.TIMEOUT;
  },
  floatingText(x, y, text, color) {
    this.floatingTexts.push({ x, y, text, color, life: 1000, maxLife: 1000, vy: -1.5, size: 18 });
  },
  spawnPowerup(x, y) {
    if (Math.random() < 0.12) {
      const types = ['hp', 'shield', 'bomb'];
      this.powerups.push(new Powerup(types[Math.floor(Math.random()*types.length)], x, y));
    }
  },
  handleCollisions() {
    for (let i = this.playerBullets.length-1; i >= 0; i--) {
      const b = this.playerBullets[i];
      for (const e of this.enemies) {
        if (!e.dead && circleHit(b, e)) {
          const killed = e.takeDamage(b.damage);
          if (killed) {
            Particles.explode(e.x, e.y, 1);
            this.addScore(e.score);
            this.spawnPowerup(e.x, e.y);
            Audio.play('explode');
            Screen.shake(5, 80);
          } else {
            Audio.play('hit');
            Particles.emit(b.x, b.y, { count: 5, minSpeed:1, maxSpeed:3, minSize:1, maxSize:3, life:150, colors:['#FFFFFF', e.color] });
          }
          b.dead = true;
          if (b.pierce > 0) b.pierce--;
          else break;
        }
      }
      if (this.boss && !this.boss.dead && !b.dead && circleHit(b, this.boss)) {
        const killed = this.boss.takeDamage(b.damage);
        Particles.emit(b.x, b.y, { count: 3, minSpeed:1, maxSpeed:2, minSize:1, maxSize:2, life:100, colors:['#FFD700'] });
        b.dead = true;
        if (killed) {
          Particles.explode(this.boss.x, this.boss.y, 3);
          this.addScore(this.boss.score);
          Screen.shake(25, 500);
          Screen.flash('#FFFFFF', 600);
          Audio.play('bigExplode');
          for (let p = 0; p < 5; p++) {
            setTimeout(() => {
              Particles.emit(this.boss.x + rand(-50,50), this.boss.y + rand(-50,50), { count:15, minSpeed:2, maxSpeed:6, minSize:2, maxSize:5, life:400, colors:['#FFD700','#FF8800','#FFFFFF'] });
            }, p * 150);
          }
          this.floatingText(this.boss.x, this.boss.y - 30, '+' + this.boss.score, '#FFD700');
          this.spawnPowerup(this.boss.x - 30, this.boss.y);
          this.spawnPowerup(this.boss.x + 30, this.boss.y);
          this.boss = null;
        }
      }
    }
    for (let i = this.enemyBullets.length-1; i >= 0; i--) {
      const b = this.enemyBullets[i];
      if (this.player && !b.dead && circleHit(b, this.player)) {
        if (this.player.takeDamage(b.damage)) {
          Particles.explode(this.player.x, this.player.y, 2);
          this.gameOver(false);
          return;
        }
        b.dead = true;
      }
    }
    for (let i = this.enemies.length-1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e.dead && this.player && circleHit(e, this.player)) {
        if (this.player.takeDamage(e.type === 'kamikaze' ? 35 : 25)) {
          Particles.explode(this.player.x, this.player.y, 2);
          this.gameOver(false);
          return;
        }
        if (e.type === 'kamikaze') {
          e.dead = true;
          Particles.explode(e.x, e.y, 1);
          Audio.play('explode');
        }
      }
    }
  },
  updateFloatingTexts(dt) {
    for (let i = this.floatingTexts.length-1; i >= 0; i--) {
      const t = this.floatingTexts[i];
      t.y += t.vy; t.life -= dt*1000;
      if (t.life <= 0) this.floatingTexts.splice(i, 1);
    }
    for (let i = this.warnings.length-1; i >= 0; i--) {
      this.warnings[i].life -= dt*1000;
      if (this.warnings[i].life <= 0) this.warnings.splice(i, 1);
    }
  },
  renderFloatingTexts(ctx) {
    for (const t of this.floatingTexts) {
      const a = Math.min(1, t.life / t.maxLife);
      ctx.globalAlpha = a; ctx.fillStyle = t.color; ctx.font = `bold ${t.size}px "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center'; ctx.shadowColor = t.color; ctx.shadowBlur = 8;
      ctx.fillText(t.text, t.x, t.y);
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    }
    for (const w of this.warnings) {
      const a = Math.min(1, w.life / w.maxLife);
      ctx.globalAlpha = a; ctx.fillStyle = '#FF0055';
      ctx.font = 'bold 48px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center'; ctx.shadowColor = '#FF0055'; ctx.shadowBlur = 20;
      ctx.fillText(w.text, CFG.W/2, CFG.H/2 - 50);
      ctx.shadowBlur = 0; ctx.globalAlpha = 1;
    }
  },
  updateHUD() {
    if (!this.player) return;
    document.getElementById('hud-hp-fill').style.width = (this.player.hp / this.player.maxHp * 100) + '%';
    document.getElementById('hud-shield-fill').style.width = (this.player.shield / this.player.maxShield * 100) + '%';
    document.getElementById('hud-score').textContent = this.score;
    document.getElementById('hud-wave').textContent = this.waveManager.wave;
    document.getElementById('hud-bombs').textContent = this.player.bombCount;
    const skillBtn = document.getElementById('skill-btn');
    const skillCd = document.getElementById('hud-skill-cd');
    if (this.player.skillTimer > 0) {
      skillBtn.classList.add('cooldown'); skillBtn.classList.remove('ready');
      const cd = Math.ceil(this.player.skillTimer / 1000);
      skillCd.style.display = 'flex'; skillCd.textContent = cd;
    } else {
      skillBtn.classList.remove('cooldown'); skillBtn.classList.add('ready');
      skillCd.style.display = 'none';
    }
    const bombBtn = document.getElementById('bomb-btn');
    if (this.player.bombCount <= 0) {
      bombBtn.classList.add('cooldown'); bombBtn.classList.remove('ready');
    } else {
      bombBtn.classList.remove('cooldown'); bombBtn.classList.add('ready');
    }
    if (this.player.comboCount > 1) {
      document.getElementById('hud-combo').textContent = '连击 x' + this.player.comboCount;
      document.getElementById('hud-combo').style.display = 'block';
    } else {
      document.getElementById('hud-combo').style.display = 'none';
    }
    if (this.boss) {
      const bb = document.getElementById('boss-hp-bar');
      bb.classList.remove('hidden'); bb.style.display = 'block';
      document.getElementById('boss-hp-fill').style.width = (this.boss.hp / this.boss.maxHp * 100) + '%';
      document.getElementById('boss-hp-text').textContent = 'BOSS - 第' + (this.boss.phase + 1) + '阶段';
    } else {
      const bb = document.getElementById('boss-hp-bar');
      bb.classList.add('hidden'); bb.style.display = 'none';
    }
  },
  update(dt) {
    Bg.update(dt, CFG.H);
    Screen.update(dt);
    if (this.state !== 'PLAYING') return;
    if(DEBUG && Math.random()<0.05){
      console.log('Game.update:', 'state', this.state, 'enemies', this.enemies.length, 'wave', this.waveManager.wave, 'inWave', this.waveManager.inWave);
    }
    this.waveManager.update(dt, this);
    if (this.player) this.player.update(dt, this);
    for (const b of this.playerBullets) b.update(dt, this);
    for (const b of this.enemyBullets) b.update(dt, this);
    for (const e of this.enemies) e.update(dt, this);
    for (const p of this.powerups) p.update(dt, this);
    if (this.boss) this.boss.update(dt, this);
    Particles.update(dt);
    this.handleCollisions();
    this.playerBullets = this.playerBullets.filter(b => !b.dead);
    this.enemyBullets = this.enemyBullets.filter(b => !b.dead);
    this.enemies = this.enemies.filter(e => !e.dead);
    this.powerups = this.powerups.filter(p => !p.dead);
    this.updateFloatingTexts(dt);
    this.updateHUD();
  },
  render() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, CFG.W, CFG.H);
    ctx.save();
    Screen.applyShake(ctx);
    Bg.render(ctx, CFG.W, CFG.H);
    for (const e of this.enemies) e.render(ctx);
    if (this.boss && !this.boss.dead) this.boss.render(ctx);
    for (const b of this.enemyBullets) b.render(ctx);
    for (const p of this.powerups) p.render(ctx);
    for (const b of this.playerBullets) b.render(ctx);
    if (this.player) this.player.render(ctx);
    Particles.render(ctx);
    this.renderFloatingTexts(ctx);
    Screen.renderFlash(ctx, CFG.W, CFG.H);
    ctx.restore();
  },
  loop(now) {
    if (!this.lastTime) this.lastTime = now;
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    try {
      this.update(dt);
      this.render();
    } catch(e) {
      console.error('Game loop error:', e);
    }
    requestAnimationFrame(this.loop.bind(this));
  },
};

window.addEventListener('DOMContentLoaded', () => Game.init());

