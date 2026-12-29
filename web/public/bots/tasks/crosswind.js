var P={gx:290,gz:-780,drag:0.095,e:0.52,mu:0.35,ba:1260,bg:1320,mb:52,mc:180};
var LND=Math.log(1-P.drag),R=91.25,ZR=93.15;
var S={},OPS=0,OPMAX=150000;
function hyp(a,b){return Math.sqrt(a*a+b*b);}
// ball: [px,py,pz,vx,vy,vz,sx,sy]  (s = rolling surface velocity)
function ballStep(b,dt,dk){
  if(b[2]<96&&b[3]===0&&b[4]===0&&Math.abs(b[5])<1)return;
  var ox=b[3],oy=b[4],oz=b[5];
  b[3]=(ox+P.gx*dt)*dk;b[4]=oy*dk;b[5]=(oz+P.gz*dt)*dk;
  b[0]+=(b[3]+ox)*.5*dt;b[1]+=(b[4]+oy)*.5*dt;b[2]+=(b[5]+oz)*.5*dt;
  if(b[2]<ZR&&b[5]<0){
    var vn=-b[5],e=vn>60?P.e:0,ux=b[3]-b[6],uy=b[4]-b[7],u=Math.sqrt(ux*ux+uy*uy);
    var lam=u>1e-3?Math.min(2/7,P.mu*vn*(1+e)/u):0;
    if(e>0){b[2]=ZR+(ZR-b[2])*e;}else b[2]=ZR;
    b[5]=e*vn;b[3]-=lam*ux;b[4]-=lam*uy;b[6]+=2.5*lam*ux;b[7]+=2.5*lam*uy;
    var s=Math.sqrt(b[6]*b[6]+b[7]*b[7]);if(s>547.5){b[6]*=547.5/s;b[7]*=547.5/s;}
  }
  if(b[0]>4096-R&&b[3]>0){b[0]=4096-R;b[3]*=-P.e;}
  else if(b[0]<-4096+R&&b[3]<0){b[0]=-4096+R;b[3]*=-P.e;}
}
function mkBall(o){var b=o.ball;return [b.pos[0],b.pos[1],b.pos[2],b.vel[0],b.vel[1],b.vel[2],R*b.ang_vel[1],-R*b.ang_vel[0]];}
// simulate ball path; returns {r:'goal'|'own'|'miss'|'none', x,z,t, miss}
function ballOutcome(b,tmax,dt){
  var dk=Math.exp(LND*dt),n=Math.ceil(tmax/dt),py;
  for(var i=0;i<n;i++){
    OPS+=5;py=b[1];var px=b[0],pz=b[2];
    ballStep(b,dt,dk);
    if(b[1]>5120&&py<=5120||b[1]<-5120&&py>=-5120){
      var L=b[1]>0?5120:-5120,f=(L-py)/(b[1]-py),x=px+f*(b[0]-px),z=pz+f*(b[2]-pz);
      var mx=801-Math.abs(x),mz=551-z,m=Math.min(mx,mz);
      return {r:m>0?(L>0?'goal':'own'):'miss',side:L,x:x,z:z,t:i*dt+f*dt+(L>0?100/Math.max(60,b[4]):0),m:m,mx:mx,mz:mz};
    }
  }
  return {r:'none',side:0,t:tmax,m:-(5120-b[1])*.5-Math.max(0,Math.abs(b[0])-700)*.5,y:b[1]};
}
var KS=[[0,.0069],[500,.00398],[1000,.00235],[1500,.001375],[1750,.0011],[2300,.00088]];
function kappa(v){
  if(v<500)return .0069-(.0069-.00398)*v/500;if(v<1000)return .00398-(.00398-.00235)*(v-500)/500;
  if(v<1500)return .00235-(.00235-.001375)*(v-1000)/500;if(v<1750)return .001375-(.000275)*(v-1500)/250;
  return .0011-.00022*Math.min(1,(v-1750)/550);
}
function hit(c,f,cv,b,out){ // c car pos, f forward unit(3) ; assumes up/right from f with zero roll
  var dx=b[0]-c[0],dy=b[1]-c[1],dz=b[2]-c[2];
  var h=Math.sqrt(f[0]*f[0]+f[1]*f[1])||1e-6,rx=-f[1]/h,ry=f[0]/h,ux=-f[2]*f[0]/h,uy=-f[2]*f[1]/h,uz=h;
  var lx=dx*f[0]+dy*f[1]+dz*f[2]-13.9,ly=dx*rx+dy*ry,lz=dx*ux+dy*uy+dz*uz-20.8;
  var qx=lx-(lx>60.25?60.25:lx<-60.25?-60.25:lx),qy=ly-(ly>43.35?43.35:ly<-43.35?-43.35:ly),qz=lz-(lz>19.35?19.35:lz<-19.35?-19.35:lz);
  var d=Math.sqrt(qx*qx+qy*qy+qz*qz);
  out.d=d;
  if(d>1e-6){out.nx=(qx*f[0]+qy*rx+qz*ux)/d;out.ny=(qx*f[1]+qy*ry+qz*uy)/d;out.nz=(qx*f[2]+qz*uz)/d;}
  else{out.nx=f[0];out.ny=f[1];out.nz=f[2];}
  return d;
}
var MF=.725; // effective normal-mass factor, tuned
function applyHit(c,f,cv,b,o){
  var rx=cv[0]-b[3],ry=cv[1]-b[4],rz=cv[2]-b[5],rs=Math.min(4600,Math.sqrt(rx*rx+ry*ry+rz*rz));
  var hx=b[0]-c[0],hy=b[1]-c[1],hz=(b[2]-c[2])*.35,a=(hx*f[0]+hy*f[1]+hz*f[2])*.35;
  hx-=a*f[0];hy-=a*f[1];hz-=a*f[2];var hl=Math.sqrt(hx*hx+hy*hy+hz*hz)||1;
  var k=rs<500?.65:rs<2300?.65-.1*(rs-500)/1800:.55-.25*(rs-2300)/2300;k*=rs/hl;
  var vn=rx*o.nx+ry*o.ny+rz*o.nz;if(vn<0)vn=0;
  var tx=rx-vn*o.nx,ty=ry-vn*o.ny,tz=rz-vn*o.nz,g=FT*MF;
  b[3]+=hx*k+vn*MF*o.nx+tx*g;b[4]+=hy*k+vn*MF*o.ny+ty*g;b[5]+=hz*k+vn*MF*o.nz+tz*g;
  b[6]=b[6]*.5;b[7]=b[7]*.5;
}
var FT=.33;
var DT=1/30;
// params q: {T, phi, s, j}; car state c
function policy(q,px,py,vx,vy,cs,sn,v,t,B,out){
  var i=Math.min(B.length-1,Math.max(0,Math.round(q.T*30)-S.k0)),b=B[i];
  var dx=q.dx,dy=q.dy,Cx=b[0]-dx*150,Cy=b[1]-dy*150;
  var rx=Cx-px,ry=Cy-py,dist=Math.sqrt(rx*rx+ry*ry),rem=q.T-t;
  var along=rx*dx+ry*dy,lat=Math.abs(rx*dy-ry*dx),L=Math.min(q.s*dist,q.lm);
  var ax,ay;
  if(rem<.05||dist<40){ax=b[0]-px;ay=b[1]-py;}else{ax=rx-dx*L;ay=ry-dy*L;}
  var al=Math.sqrt(ax*ax+ay*ay)||1,f=(ax*cs+ay*sn)/al,r=(-ax*sn+ay*cs)/al;
  var ang=f>0?r:(r>0?1:-1);if(f>.0&&ang>1)ang=1;
  var w=ang*q.kp;out.steer=w>1?1:w<-1?-1:w;
  var want=rem>.04?(dist+.15*lat)/rem:2300;
  out.boost=false;out.thr=1;
  if(want>v+60&&(f>.6||v<600)){out.boost=want>1390||want>v+250;}
  else if(want<v-300)out.thr=-1;else if(want<v-20)out.thr=0;
  if(f<.2&&v>900)out.thr=v>1300?-1:0;
}
var _o={},_h={},_f=[0,0,0],_c=[0,0,0],_cv=[0,0,0];
function rollout(q,car,B,mode,tl){
  var px=car.x,py=car.y,z=car.z,cs=car.cs,sn=car.sn,v=car.v,bo=car.boost,vz=0,air=false,ja=0,vx=v*cs,vy=v*sn,w=car.w,vs=car.vs;
  var N=Math.min(B.length-1,Math.ceil((q.T-S.t)*30)+14),md=1e9;
  for(var i=0;i<N;i++){
    OPS+=17;var t=S.t+i*DT;
    if(!air){
      policy(q,px,py,vx,vy,cs,sn,v,t,B,_o);
      var a=0;
      if(_o.thr>0){a=v<0?3500:v<1400?1600-1440*v/1400:v<1410?160-16*(v-1400):0;}
      else if(_o.thr<0)a=v>0?-3500:-1600;else a=v>0?-525:525;
      if(_o.boost&&bo>0){a+=P.bg;bo-=33.33*DT;}
      var nv=v+a*DT;if(nv>2300)nv=2300;
      var tw=_o.steer*kappa(nv<0?-nv:nv)*nv;w+=(tw-w)*.48;var th=w*DT;vs+=(-w*nv*.04-vs)*.4;
      var c1=1-th*th*.5,nc=cs*c1-sn*th,ns=sn*c1+cs*th,nn=1/Math.sqrt(nc*nc+ns*ns);cs=nc*nn;sn=ns*nn;v=nv;
      vx=v*cs-vs*sn;vy=v*sn+vs*cs;
      if(q.j>0&&t>=q.j){air=true;vz=291.67;ja=0;}
    }
    if(air){ja+=DT;vz+=(P.gz+(ja<.21?1458:0))*DT;vx+=P.gx*DT;z+=vz*DT;if(z<17){z=17;air=false;q.j=0;vz=0;}}
    px+=vx*DT;py+=vy*DT;
    var b=B[i+1],ex=b[0]-px,ey=b[1]-py,ez=b[2]-z,d2=ex*ex+ey*ey+ez*ez;
    if(d2<md)md=d2;
    if(d2<62500){
      _c[0]=px;_c[1]=py;_c[2]=z;_f[0]=cs;_f[1]=sn;_f[2]=0;_cv[0]=vx;_cv[1]=vy;_cv[2]=vz;
      var d=hit(_c,_f,_cv,b,_h);
      if(d<R){
        var nb=[b[0],b[1],b[2],b[3],b[4],b[5],b[6],b[7]];
        var cl=(vx-b[3])*_h.nx+(vy-b[4])*_h.ny+(vz-b[5])*_h.nz,bk=0;
        for(var kk=0;kk<2&&cl>50;kk++){
          var db=Math.min(DT-bk,Math.max(-.01,(R-_h.d)/cl));bk+=db;
          _c[0]-=vx*db;_c[1]-=vy*db;_c[2]-=vz*db;nb[0]-=b[3]*db;nb[1]-=b[4]*db;nb[2]-=b[5]*db;
          hit(_c,_f,_cv,nb,_h);
        }
        applyHit(_c,_f,_cv,nb,_h);
        var tc=t+DT-bk;
        return score(nb,tc,mode,tl,q);
      }
    }
  }
  return -4000-Math.sqrt(md);
}
function score(nb,tc,mode,tl,q){
  var vy=nb[4],vz=nb[5],r,left=S.t+tl-tc;
  if(mode==='save'){
    r=ballOutcome(nb,Math.min(4,Math.max(.5,left+.3)),DT);
    if(r.r==='own')return -1000-r.m+r.t*50;
    var s=1000+Math.min(vy,1500)*.4-(tc-S.t)*250;
    if(r.side<0&&r.m>-150)s-=(150+r.m)*4;
    if(q.j>0)s-=80;
    return s;
  }
  r=ballOutcome(nb,Math.min(4.5,Math.max(.3,left)),DT);
  if(r.r==='goal'){
    var tg=tc+r.t-S.t;
    return 1000-90*tg+Math.min(r.mx,450)*1.0+Math.min(r.mz,200)*1.0-(tg>tl-.3?900:tg>tl-.8?300:0)-(q.j>0?80:0);
  }
  return -500+Math.max(-3000,Math.min(0,r.m))-(tc-S.t)*20-(r.side<0?2000:0);
}
function randn(){return (Math.random()+Math.random()+Math.random()-1.5)*1.6;}
function mkq(T,phi,s,lm,kp,j){return {T:T,phi:phi,dx:Math.cos(phi),dy:Math.sin(phi),s:s,lm:lm,kp:kp,j:j};}
function plan(o,me,B,mode,NS){
  var car={x:me.pos[0],y:me.pos[1],z:me.pos[2],cs:0,sn:0,v:0,boost:me.boost,w:me.ang_vel[2]};
  var h=hyp(me.forward[0],me.forward[1])||1;car.cs=me.forward[0]/h;car.sn=me.forward[1]/h;car.v=me.vel[0]*car.cs+me.vel[1]*car.sn;car.vs=-me.vel[0]*car.sn+me.vel[1]*car.cs;
  var tl=o.time_remaining,best=null,bs=-1e9;
  if(S.best&&S.mode===mode&&S.best.T>S.t){best=S.best;bs=rollout(best,car,B,mode,tl)+15;}
  var tmax=Math.min((B.length-2)/30,Math.max(.4,tl-.3));
  for(var i=0;i<NS&&OPS<OPMAX;i++){
    var q;
    if(best&&bs>-3900&&i>(S.best?NS*.3:NS*.55)){
      var sc=i%3===0?1:i%3===1?.35:.12;
      q=mkq(best.T+randn()*.25*sc,best.phi+randn()*.25*sc,Math.max(0,best.s+randn()*.3*sc),Math.max(50,best.lm+randn()*500*sc),Math.max(1.5,best.kp+randn()*1.5*sc),best.j>0?best.j+randn()*.1*sc:0);
      if(q.T<S.t+.03)q.T=S.t+.03;
    }else{
      var T=S.t+.1+Math.random()*(tmax-.1),b=B[Math.min(B.length-1,Math.round((T-S.t)*30))],ph;
      if(mode==='save'){ph=Math.random()<.5?Math.atan2(b[1]-car.y,b[0]-car.x)+randn()*.4:Math.PI/2+randn()*1.2;}
      else ph=Math.atan2(5120-b[1],-b[0]*1.0-250+randn()*500)+randn()*.3;
      q=mkq(T,ph,Math.random()*.9,300+Math.random()*2000,2+Math.random()*4,0);
      if(Math.random()<(mode==='save'?.35:.2)&&b[2]>150)q.j=Math.max(S.t+.01,T-.05-Math.random()*.5);
    }
    var s=rollout(q,car,B,mode,tl);
    if(s>bs){bs=s;best=q;}
  }
  S.best=best;S.mode=mode;S.bs=bs;
  if(mode==='shot'&&bs<150){
    var bq=B[Math.min(B.length-1,24)],gx=-bq[0]*.9,gy=5120-bq[1],gl=hyp(gx,gy)||1;gx/=gl;gy/=gl;
    var ty=bq[1]-gy*900,tx=bq[0]-gx*900;
    if(car.y>bq[1]-350&&Math.abs(car.x-bq[0])<260&&car.y>bq[1]-100)tx=bq[0]+(car.x>bq[0]?500:-500);
    var ex=tx-car.x,ey=ty-car.y,el=hyp(ex,ey)||1;
    if(car.y>bq[1]-500||bs<-3900){
      if(car.y<=bq[1]-500){ex=bq[0]-car.x;ey=bq[1]-car.y;el=hyp(ex,ey)||1;}
      var ff=(ex*car.cs+ey*car.sn)/el,rr=(-ex*car.sn+ey*car.cs)/el;
      return {throttle:ff<-.2&&car.v>1100?-1:1,steer:ff<0?(rr>0?1:-1):Math.max(-1,Math.min(1,rr*4)),pitch:0,yaw:0,roll:0,jump:false,boost:ff>.85&&el>500&&car.v<1900,handbrake:ff<-.3&&car.v>400&&car.v<1200};
    }
  }
  policy(best,car.x,car.y,me.vel[0],me.vel[1],car.cs,car.sn,car.v,S.t,B,_o);
  var jump=best.j>0&&S.t+DT*.5>=best.j;
  if(jump&&me.on_ground)S.jt=S.t;
  return {throttle:_o.thr,steer:_o.steer,pitch:0,yaw:0,roll:0,jump:jump,boost:_o.boost,handbrake:false};
}
function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
function cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
function orient(me,d,out){
  var f=dot(d,me.forward),u=dot(d,me.up),r=dot(d,me.right),w=cross(me.ang_vel,me.forward);
  var pr=dot(w,me.up),yr=dot(w,me.right),pa=Math.atan2(u,Math.sqrt(f*f+r*r)*(f<0&&Math.abs(u)>.2?-1:1)),ya=Math.atan2(r,f);
  if(Math.abs(ya)>1.6&&Math.abs(u)>.3)ya=0;
  function cl(x){return x>1?1:x<-1?-1:x;}
  out.pitch=cl(pa*4.5-pr*.75);out.yaw=cl(ya*4.5-yr*.9);
  var rr=dot(cross(me.ang_vel,me.up),me.right); // tilt rate of up toward right
  out.roll=cl(-me.right[2]*-1.5*(-1)*0);
}
// aerial: q {T, j (jump time), dj}
function aerRoll(q,car,B,final){
  var p=[car.x,car.y,car.z],v=[car.vx,car.vy,car.vz],f=[car.f[0],car.f[1],car.f[2]],bo=car.boost,air=car.air,ja=air?S.t-S.jt:0,wr=car.wr||0,djd=S.dj;
  var iT=Math.round((q.T-S.t)*30),N=Math.min(B.length-2,iT+8),md=1e9,tb=B[Math.min(B.length-1,Math.max(0,iT))],sp=hyp(v[0],v[1]),wy=car.w;
  for(var i=0;i<N;i++){
    OPS+=16;var t=S.t+i*DT,rem=q.T-t;
    if(!air){
      var ax=tb[0]-p[0]-.5*P.gx*(q.T-q.j)*(q.T-q.j)*.8,ay=tb[1]-p[1],al=Math.sqrt(ax*ax+ay*ay)||1,h=Math.sqrt(f[0]*f[0]+f[1]*f[1]),cs=f[0]/h,sn=f[1]/h;
      var r=(-ax*sn+ay*cs)/al;if(ax*cs+ay*sn<0)r=r>0?1:-1;var st=Math.max(-1,Math.min(1,r*4));
      var a=(sp<1400?1600-1440*sp/1400:0);if(q.gb&&bo>0){a+=P.bg;bo-=1.111;}
      sp=Math.min(2300,sp+a*DT);wy+=(st*kappa(sp)*sp-wy)*.55;var th=wy*DT,nc=cs-sn*th,ns=sn+cs*th,nn=Math.sqrt(nc*nc+ns*ns);
      f[0]=nc/nn;f[1]=ns/nn;f[2]=0;v[0]=sp*f[0];v[1]=sp*f[1];v[2]=0;
      if(t>=q.j){air=true;ja=0;v[2]=291.67;}
    }else{
      ja+=DT;
      if(ja<.21)v[2]+=1458.33*DT;
      if(q.dj&&!djd&&ja>.26){djd=true;v[2]+=291.67;}
      var rm=Math.max(rem,.06),X=tb[0]-p[0]-v[0]*rm-.5*P.gx*rm*rm,Y=tb[1]-p[1]-v[1]*rm,Z=tb[2]+q.dz-p[2]-v[2]*rm-.5*P.gz*rm*rm;
      var D=Math.sqrt(X*X+Y*Y+Z*Z)||1,gx=X/D,gy=Y/D,gz=Z/D,c=gx*f[0]+gy*f[1]+gz*f[2];
      var ang=Math.acos(c>1?1:c<-1?-1:c),need=2*D/(rm*rm);
      if(ang>.01){
        wr=Math.min(5,wr+10*DT,Math.sqrt(2*9*ang)*.9);var da=Math.min(ang,wr*DT),k=da/ang; // slerp approx
        f[0]+=(gx-f[0])*k;f[1]+=(gy-f[1])*k;f[2]+=(gz-f[2])*k;var m=Math.sqrt(f[0]*f[0]+f[1]*f[1]+f[2]*f[2])||1;f[0]/=m;f[1]/=m;f[2]/=m;
      }
      if(c>.75&&need>400&&bo>0){v[0]+=f[0]*(P.ba+66)*DT;v[1]+=f[1]*(P.ba+66)*DT;v[2]+=f[2]*(P.ba+66)*DT;bo-=1.111;}
      v[0]+=P.gx*DT;v[2]+=P.gz*DT;var vm=Math.sqrt(v[0]*v[0]+v[1]*v[1]+v[2]*v[2]);if(vm>2300){v[0]*=2300/vm;v[1]*=2300/vm;v[2]*=2300/vm;}
    }
    p[0]+=v[0]*DT;p[1]+=v[1]*DT;p[2]+=v[2]*DT;if(p[2]<17){p[2]=17;if(air&&ja>.1)return -md-500;}
    var b=B[i+1],ex=b[0]-p[0],ey=b[1]-p[1],ez=b[2]-p[2],d2=ex*ex+ey*ey+ez*ez;
    if(d2<90000&&air){
      var d=hit(p,f,v,b,_h);
      if(d<R-8){if(b[2]>440)return 1000-(t-S.t)*100+Math.min(b[2]-440,150)*1.5;return -200-(440-b[2]);}
      if(b[2]>440&&d<md)md=d;
    }else if(b[2]>440){var dd=Math.sqrt(d2);if(dd<md)md=dd;}
  }
  return -md-100;
}
function aerial(o,me,B){
  var air=!me.on_ground&&S.jt!==undefined||S.jt!==undefined&&S.t-S.jt<.12;
  var w=cross(me.ang_vel,me.forward),car={x:me.pos[0],y:me.pos[1],z:me.pos[2],vx:me.vel[0],vy:me.vel[1],vz:me.vel[2],f:me.forward,boost:me.boost,air:air,w:me.ang_vel[2],wr:Math.sqrt(dot(w,w))};
  var best=S.ab,bs=-1e9,tz=0;
  for(var i=0;i<B.length;i++)if(B[i][2]>440)tz=i/30;
  if(tz<.05)return null;
  if(best)bs=aerRoll(best,car,B)+10;
  for(i=0;i<220&&OPS<OPMAX;i++){
    var q,T;
    if(best&&i>70){var sc=i%3===0?1:i%3===1?.3:.1;q={T:Math.max(S.t+.05,best.T+randn()*.2*sc),j:best.j+randn()*.2*sc,dj:Math.random()<.1?!best.dj:best.dj,dz:Math.max(-130,Math.min(40,best.dz+randn()*50*sc)),gb:Math.random()<.05?!best.gb:best.gb};}
    else{T=S.t+.1+Math.random()*tz;q={T:T,j:S.t+Math.random()*(T-S.t)*(i%2),dj:Math.random()<.5,dz:-100*Math.random(),gb:Math.random()<.85};}
    if(air)q.j=0;
    var s=aerRoll(q,car,B);if(s>bs){bs=s;best=q;}
  }
  S.ab=best;S.bs=bs;
  var c={throttle:1,steer:0,pitch:0,yaw:0,roll:0,jump:false,boost:false,handbrake:false};
  var tb=B[Math.min(B.length-1,Math.max(0,Math.round((best.T-S.t)*30)))];
  if(!air){
    var ax=tb[0]-car.x-.5*P.gx*(best.T-best.j)*(best.T-best.j)*.8,ay=tb[1]-car.y,al=hyp(ax,ay)||1,fr=(ax*me.right[0]+ay*me.right[1])/al,ff=(ax*me.forward[0]+ay*me.forward[1])/al;
    c.steer=ff<0?(fr>0?1:-1):Math.max(-1,Math.min(1,fr*4));c.boost=best.gb;
    if(S.t+.5*DT>=best.j&&me.on_ground){c.jump=true;S.jt=S.t;S.dj=false;}
    return c;
  }
  var ja=S.t-S.jt;
  if(ja<.2)c.jump=true;
  else if(best.dj&&!S.dj&&ja>.25&&me.has_flip){c.jump=true;S.dj=true;}
  var rm=Math.max(best.T-S.t,.06),X=[tb[0]-car.x-car.vx*rm-.5*P.gx*rm*rm,tb[1]-car.y-car.vy*rm,tb[2]+best.dz-car.z-car.vz*rm-.5*P.gz*rm*rm],D=Math.sqrt(dot(X,X))||1;
  X[0]/=D;X[1]/=D;X[2]/=D;
  orient(me,X,c);if(c.jump&&ja>.22){c.pitch=0;c.yaw=0;c.roll=0;}
  c.boost=dot(X,me.forward)>.75&&2*D/(rm*rm)>400;
  return c;
}
function buildB(b0,n){var B=[b0.slice()],b=b0.slice(),dt=1/120,dk=Math.exp(LND*dt);
  for(var i=0;i<n;i++){OPS+=18;for(var k=0;k<4;k++)ballStep(b,dt,dk);B.push(b.slice());}return B;}
var RocketBotModule={bot:{
  reset:function(m){S={};},
  step:function(o){
    OPS=0;var me=null;for(var i=0;i<o.cars.length;i++)if(o.cars[i].id===o.my_car_id)me=o.cars[i];
    if(S.t0===undefined||o.tick<S.lt)S={t0:o.tick};
    S.lt=o.tick;S.t=(o.tick-S.t0)/30;S.k0=o.tick-S.t0;
    var b0=mkBall(o),pr=S.pred;
    if(pr&&(Math.abs(pr[3]-b0[3])+Math.abs(pr[4]-b0[4])+Math.abs(pr[5]-b0[5])>150)&&hyp(b0[0]-me.pos[0],b0[1]-me.pos[1])<450)S.touched=true;
    var n=Math.max(20,Math.min(200,Math.ceil(o.time_remaining*30)+2)),B=buildB(b0,n);S.pred=B[1];
    if(S.kind===undefined){
      var ap=b0[2]+(b0[5]>0?b0[5]*b0[5]/(-2*P.gz):0),r0=ballOutcome(b0.slice(),6,DT);
      S.kind=r0.r==='own'||b0[4]<-700?'save':ap>690?'aerial':'shot';
    }
    var c=null,idle={throttle:0,steer:0,pitch:0,yaw:0,roll:0,jump:false,boost:false,handbrake:false};
    var r=ballOutcome(b0.slice(),Math.min(6,o.time_remaining+.3),DT);
    if(S.kind==='aerial'&&!S.touched)c=aerial(o,me,B);
    if(!c){
      if(!me.on_ground){
        c=idle;var hv=hyp(me.vel[0],me.vel[1]);
        if(S.jt!==undefined&&S.t-S.jt<.2)c.jump=true;
        else if(S.kind==='aerial'||me.up[2]<.8||Math.abs(me.forward[2])>.2)orient(me,hv>100?[me.vel[0]/hv,me.vel[1]/hv,0]:[0,1,0],c);
        c.throttle=1;
      }else if(S.kind==='save'){
        if(r.r==='own'||!S.touched)c=plan(o,me,B,'save',130);
        else{c=idle;c.throttle=Math.abs(dot(me.vel,me.forward))>100?(dot(me.vel,me.forward)>0?-1:1):0;}
      }else if(r.r==='goal'&&r.m>40&&r.t<Math.max(.9,o.time_remaining-.7)&&(r.t<2.2||hyp(b0[0]-me.pos[0],b0[1]-me.pos[1])>1500))c=idle;
      else c=plan(o,me,B,'shot',130);
    }
    return {controls:c,intent:{role:"attack",label:S.kind+' '+Math.round(S.bs||0)}};
  }}};
