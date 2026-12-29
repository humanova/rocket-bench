// roll(S,H,tick): rollout of the base policy with plan Q (blocks of BL ticks starting at block B0). Returns J.
var DT=1/120,D4=1/30,HX=58.25331,HY=41.34970,HZ=17.32955,OX=13.87566,OZ=20.75499,RM=93.25;
var IX=180/3*(43.3497*43.3497+19.32955*19.32955),IY=180/3*(60.25331*60.25331+19.32955*19.32955),IZ=180/3*(60.25331*60.25331+43.3497*43.3497),IB=0.4*30*91.25*91.25;
var TS=2*Math.PI/65536*1000,TPD=130*TS*DT,TYD=95*TS*DT,TRD=400*TS*DT,DPD=30*TS*DT,DYD=20*TS*DT,DRD=50*TS*DT;
var BD=Math.pow(0.97,DT),BD4=BD*BD*BD*BD,GD=650*DT;
var BP=DT*(BD+BD*BD+BD*BD*BD+BD4), GP=0,GV=0;(function(){var v=0,x=0;for(var i=0;i<4;i++){v=v*BD-GD;x+=v*DT;}GP=x;GV=v;})();
var BL=12,Q=new Float64Array(160),B0=0;
var TG=[0,0,0,0,0,0]; // beacons
var W={br:8700,bf:5,dist:1/1300,lead:0.5,off:0.6,vz:0.0,lat0:60,low:0.5,time:0.02,belly:0.1,next:0.15,hi:0.3};
var E=new Float64Array(27),FIRST=[0,0,0,0,0,0,9],LOG=null,RK=0,RF=0,OPC=0;
function roll(S,H,tick){
 var bx=S[0],by=S[1],bz=S[2],vx=S[3],vy=S[4],vz=S[5],wx=S[6],wy=S[7],wz=S[8];
 var cx=S[9],cy=S[10],cz=S[11],ux=S[12],uy=S[13],uz=S[14];
 var fx=S[18],fy=S[19],fz=S[20],px=S[21],py=S[22],pz=S[23];
 var rx=py*fz-pz*fy, ry=pz*fx-px*fz, rz=px*fy-py*fx;
 var op=-(rx*S[15]+ry*S[16]+rz*S[17]),oy=px*S[15]+py*S[16]+pz*S[17],or=-(fx*S[15]+fy*S[16]+fz*S[17]);
 var bt=S[24],xt=S[25],tx=TG[0],ty=TG[1],tz=TG[2],mx2=TG[3],my2=TG[4],mz2=TG[5],J=0,kk=0,belly=0,off=0;
 var i=0,m,q,qi,inb=1;
 for(;i<H;i++){
  // ---- policy
  var gx0=bx-cx-5.347477*px,gy0=by-cy-5.347477*py,gz0=bz-cz-5.347477*pz,dvx=vx-ux,dvy=vy-uy,dvz=vz-uz;
  var ds=Math.sqrt(gx0*gx0+gy0*gy0+gz0*gz0)-154.8567; if(ds<0)ds=0;
  var w=dvx*fx+dvy*fy+dvz*fz;
  var tau=(w+Math.sqrt(w*w+2000*ds))/1000; if(tau>1.2)tau=1.2; if(tau<0)tau=0;
  var tb=tau*0.6328158,vzb=vz-650*tb;
  var ax=0.351799*(tx+0.03031887*(mx2-tx)-bx-vx*tb)-0.6844961*vx, ay=0.351799*(ty+0.03031887*(my2-ty)-by-vy*tb)-0.6844961*vy;
  m=Math.sqrt(ax*ax+ay*ay); if(m>45.68485){m=45.68485/m;ax*=m;ay*=m;}
  var az=1.124476*(tz+(-261.3174)+0.03031887*(mz2-tz)-bz-vz*tb+325*tb*tb)-3.724685*vzb; if(az>1250.267)az=1250.267;else if(az<-195.6336)az=-195.6336;
  qi=((((tick+i)/BL)|0)-B0)*8;
  ax+=Q[qi];ay+=Q[qi+1];
  var gz=az+650+Q[qi+2],an=Math.sqrt(ax*ax+ay*ay+gz*gz),n=1/an,nx=ax*n,ny=ay*n,nz=gz*n;
  var ex=gx0-nx*154.8567-0.01408115*ax,ey=gy0-ny*154.8567-0.01408115*ay,ez=gz0-nz*154.8567;
  var s=ex*nx+ey*ny+ez*nz,dva=dvx*nx+dvy*ny+dvz*nz,ti=1/(tau+0.712667),k1=10.10719*ti*ti,k2=3.087818*ti;
  m=666.9929-k1*s-k2*dva;
  var gx=k1*ex+k2*dvx+m*nx+Q[qi+4],gy=k1*ey+k2*dvy+m*ny+Q[qi+5],gzz=k1*ez+k2*dvz+m*nz+Q[qi+6];
  q=1/Math.sqrt(gx*gx+gy*gy+gzz*gzz+1e-9);gx*=q;gy*=q;gzz*=q;
  var c=fx*gx+fy*gy+fz*gzz,eu=gx*px+gy*py+gzz*pz,er=gx*rx+gy*ry+gzz*rz,sn=Math.sqrt(eu*eu+er*er);
  if(sn>1e-6){m=Math.atan2(sn,c)/sn;eu*=m;er*=m;}else if(c<0)eu=3;
  var P1=12.50129*eu-1.959546*op;if(P1>1)P1=1;else if(P1<-1)P1=-1;
  var Y1=(12.50129*er-1.959546*oy)*0.6516999;if(Y1>1)Y1=1;else if(Y1<-1)Y1=-1;
  var R1=-0.3120248*or;if(R1>1)R1=1;else if(R1<-1)R1=-1;
  var bb=2.224727*s+0.6406889*((-57.56002)+Q[qi+3]+0.6259852*(an-650)+dva),thr=bb/40+1,bo=0;
  if(c>0.8359631){if(bb>0)bo=1;}else thr=-1;
  if(thr>1)thr=1;else if(thr<-1)thr=-1;
  if(i===0){FIRST[0]=thr;FIRST[1]=P1;FIRST[2]=Y1;FIRST[3]=R1;FIRST[4]=bo;}
  // ---- physics
  var dx=bx-cx,dy=by-cy,dz=bz-cz;
  var lx=dx*fx+dy*fy+dz*fz-OX,ly=dx*rx+dy*ry+dz*rz,lz=dx*px+dy*py+dz*pz-OZ;
  var kx=lx>HX?lx-HX:lx<-HX?lx+HX:0,ky=ly>HY?ly-HY:ly<-HY?ly+HY:0,kz=lz>HZ?lz-HZ:lz<-HZ?lz+HZ:0;
  m=95.1+(Math.sqrt(dvx*dvx+dvy*dvy+dvz*dvz)+450)*D4;
  var absP=P1<0?-P1:P1,absY=Y1<0?-Y1:Y1,qp=1-DPD*(1-absP),qy=1-DYD*(1-absY),qr=1-DRD,ip=P1*TPD,iy=Y1*TYD,ir=R1*TRD;
  if(kx*kx+ky*ky+kz*kz>m*m){
   // free flight, 4 ticks at once
   var nb=0;if(bt>0){if(bo||bt<9){nb=4;bt+=4;}else{nb=bt<12?12-bt:0;bt=0;}}else if(bo){nb=4;bt=4;}
   var a1=op*qp+ip,a2=a1*qp+ip,a3=a2*qp+ip;op=a3*qp+ip;var sp=(a1+a2+a3+op)*DT;
   a1=oy*qy+iy;a2=a1*qy+iy;a3=a2*qy+iy;oy=a3*qy+iy;var sy=(a1+a2+a3+oy)*DT;
   a1=or*qr+ir;a2=a1*qr+ir;a3=a2*qr+ir;or=a3*qr+ir;var sr=(a1+a2+a3+or)*DT;
   m=op*op+oy*oy+or*or;if(m>30.25){m=5.5/Math.sqrt(m);op*=m;oy*=m;or*=m;}
   m=(sp*sp+sy*sy+sr*sr)*0.5;
   // a=(-sr,-sp,sy) in (f,r,u); second order rotation
   var ff=1-m+sr*sr*0.5,fr=sy+sr*sp*0.5,fu=sp-sr*sy*0.5, uf=-sp-sr*sy*0.5,ur=sr-sp*sy*0.5,uu=1-m+sy*sy*0.5;
   var x1=fx*ff+rx*fr+px*fu,y1=fy*ff+ry*fr+py*fu,z1=fz*ff+rz*fr+pz*fu;
   px=fx*uf+rx*ur+px*uu;py=fy*uf+ry*ur+py*uu;pz=fz*uf+rz*ur+pz*uu;
   m=1.5-0.5*(x1*x1+y1*y1+z1*z1);x1*=m;y1*=m;z1*=m;
   m=px*x1+py*y1+pz*z1;px-=m*x1;py-=m*y1;pz-=m*z1;m=1.5-0.5*(px*px+py*py+pz*pz);px*=m;py*=m;pz*=m;
   m=(1058.3334*nb*0.25+thr*66.667);
   var mxx=(fx+0.375*(x1-fx))*m,myy=(fy+0.375*(y1-fy))*m,mzz=(fz+0.375*(z1-fz))*m-650;
   fx=x1;fy=y1;fz=z1;rx=py*fz-pz*fy;ry=pz*fx-px*fz;rz=px*fy-py*fx;
   cx+=ux*D4+mxx*0.000694444;cy+=uy*D4+myy*0.000694444;cz+=uz*D4+mzz*0.000694444;
   ux+=mxx*D4;uy+=myy*D4;uz+=mzz*D4;
   bx+=vx*BP;by+=vy*BP;bz+=vz*BP+GP;vx*=BD4;vy*=BD4;vz=vz*BD4+GV;
   xt+=4;OPC+=60;
  }else for(var t=0;t<4;t++){
   OPC+=40;if(bt>0){if(bo||bt<12)bt++;else bt=0;}else if(bo)bt=1;
   var acc=((bt>0?1058.3334:0)+thr*66.667)*DT;
   op=op*qp+ip;oy=oy*qy+iy;or=or*qr+ir;
   vx*=BD;vy*=BD;vz*=BD;xt++;
   dx=bx-cx;dy=by-cy;dz=bz-cz;
   lx=dx*fx+dy*fy+dz*fz-OX;ly=dx*rx+dy*ry+dz*rz;lz=dx*px+dy*py+dz*pz-OZ;
   kx=lx>HX?lx-HX:lx<-HX?lx+HX:0;ky=ly>HY?ly-HY:ly<-HY?ly+HY:0;kz=lz>HZ?lz-HZ:lz<-HZ?lz+HZ:0;
   var d2=kx*kx+ky*ky+kz*kz,jx=0,jy=0,jz=0,hx=0,hy=0,hz=0;
   if(d2<9039.3&&d2>0.01){
    var d=Math.sqrt(d2),pen=d-RM;m=1/d;var mx=kx*m,my=ky*m,mz=kz*m;
    nx=mx*fx+my*rx+mz*px;ny=mx*fy+my*ry+mz*py;nz=mx*fz+my*rz+mz*pz;
    var qx=lx-kx+OX+2*mx,qyy=ly-ky+2*my,qz=lz-kz+OZ+2*mz; // body coords of contact rel to car pos
    if(xt>1){xt=0;
     m=vx-ux;q=vy-uy;n=vz-uz;var rs=Math.sqrt(m*m+q*q+n*n);
     hz=dz*0.35;m=1/Math.sqrt(dx*dx+dy*dy+hz*hz);hx=dx*m;hy=dy*m;hz*=m;
     m=(hx*fx+hy*fy+hz*fz)*0.35;hx-=m*fx;hy-=m*fy;hz-=m*fz;
     m=rs*(rs<500?0.65:0.65-(rs-500)*0.0000555556)/Math.sqrt(hx*hx+hy*hy+hz*hz);hx*=m;hy*=m;hz*=m;}
    vz-=GD;ux+=fx*acc;uy+=fy*acc;uz+=fz*acc-GD;
    // body rates vector in (f,r,u): (-or,-op,oy)
    var w1=-or,w2=-op,w3=oy;
    var c1=w2*qz-w3*qyy,c2=w3*qx-w1*qz,c3=w1*qyy-w2*qx;
    // contact point velocity of ball: w x (-n R)
    var g1=vx-ux-91.25*(wy*nz-wz*ny),g2=vy-uy-91.25*(wz*nx-wx*nz),g3=vz-uz-91.25*(wx*ny-wy*nx);
    // to body
    var e1=g1*fx+g2*fy+g3*fz-c1,e2=g1*rx+g2*ry+g3*rz-c2,e3=g1*px+g2*py+g3*pz-c3;
    var vn=e1*mx+e2*my+e3*mz,t1=e1-vn*mx,t2=e2-vn*my,t3=e3-vn*mz,tl=Math.sqrt(t1*t1+t2*t2+t3*t3);
    if(vn<0){
     m=1/(tl+1e-9);t1*=m;t2*=m;t3*=m;
     var N1=qyy*mz-qz*my,N2=qz*mx-qx*mz,N3=qx*my-qyy*mx,T1=qyy*t3-qz*t2,T2=qz*t1-qx*t3,T3=qx*t2-qyy*t1;
     var NI1=N1/IX,NI2=N2/IY,NI3=N3/IZ,TI1=T1/IX,TI2=T2/IY,TI3=T3/IZ;
     var knn=0.0388888889+N1*NI1+N2*NI2+N3*NI3,ktt=0.0388888889+8326.5625/IB+T1*TI1+T2*TI2+T3*TI3,knt=N1*TI1+N2*TI2+N3*TI3;
     var det=1/(knn*ktt-knt*knt),jn=(tl*knt-vn*ktt)*det,jt=(knt*vn-knn*tl)*det;
     if(jt<-2*jn){jn=-vn/(knn-2*knt);jt=-2*jn;}else if(jt>2*jn){jn=-vn/(knn+2*knt);jt=2*jn;}
     if(jn>0){
      e1=jn*mx+jt*t1;e2=jn*my+jt*t2;e3=jn*mz+jt*t3;
      jx=e1*fx+e2*rx+e3*px;jy=e1*fy+e2*ry+e3*py;jz=e1*fz+e2*rz+e3*pz;
      vx+=jx/30;vy+=jy/30;vz+=jz/30;ux-=jx/180;uy-=jy/180;uz-=jz/180;
      m=91.25/IB;wx-=(ny*jz-nz*jy)*m;wy-=(nz*jx-nx*jz)*m;wz-=(nx*jy-ny*jx)*m;
      or+=jn*NI1+jt*TI1;op+=jn*NI2+jt*TI2;oy-=jn*NI3+jt*TI3;
     }
    }
    if(pen<0){m=-pen*0.8/7;bx+=nx*m*6;by+=ny*m*6;bz+=nz*m*6;cx-=nx*m;cy-=ny*m;cz-=nz*m;}
   }else{vz-=GD;ux+=fx*acc;uy+=fy*acc;uz+=fz*acc-GD;}
   bx+=vx*DT;by+=vy*DT;bz+=vz*DT;cx+=ux*DT;cy+=uy*DT;cz+=uz*DT;
   vx+=hx;vy+=hy;vz+=hz;
   // rotate (a=(-or,-op,oy)*DT in f,r,u)
   var s1=op*DT,s2=oy*DT,s3=or*DT;m=(s1*s1+s2*s2+s3*s3)*0.5;
   ff=1-m+s3*s3*0.5;fr=s2+s3*s1*0.5;fu=s1-s3*s2*0.5;uf=-s1-s3*s2*0.5;ur=s3-s1*s2*0.5;uu=1-m+s2*s2*0.5;
   x1=fx*ff+rx*fr+px*fu;y1=fy*ff+ry*fr+py*fu;z1=fz*ff+rz*fr+pz*fu;
   px=fx*uf+rx*ur+px*uu;py=fy*uf+ry*ur+py*uu;pz=fz*uf+rz*ur+pz*uu;
   m=1.5-0.5*(x1*x1+y1*y1+z1*z1);fx=x1*m;fy=y1*m;fz=z1*m;
   m=px*fx+py*fy+pz*fz;px-=m*fx;py-=m*fy;pz-=m*fz;m=1.5-0.5*(px*px+py*py+pz*pz);px*=m;py*=m;pz*=m;
   rx=py*fz-pz*fy;ry=pz*fx-px*fz;rz=px*fy-py*fx;
   m=op*op+oy*oy+or*or;if(m>30.25){m=5.5/Math.sqrt(m);op*=m;oy*=m;or*=m;}
  }
  m=wx*wx+wy*wy+wz*wz;if(m>36){m=6/Math.sqrt(m);wx*=m;wy*=m;wz*=m;}
  if(i===0){FIRST[5]=bt;FIRST[6]=xt;}
  // ---- bookkeeping
  dx=bx-cx;dy=by-cy;dz=bz-cz;m=dx*px+dy*py+dz*pz;
  if(m<0){q=dx*fx+dy*fy+dz*fz;n=dx*rx+dy*ry+dz*rz;q=q>51.25?q-51.25:q<-34?q+34:0;n=n>26?n-26:n<-26?n+26:0;m=m<-30?m+30:0;
   if(q*q+n*n+m*m<W.br){if(inb===0){RF=2;RK=kk;return J-W.bf+3*i/H;}J-=0.05;}else inb=0;}else inb=0;
  dx=bx-tx;dy=by-ty;dz=bz-tz;
  if(kk<2&&dx*dx+dy*dy+dz*dz<84100){kk++;J+=1+W.time*(H-i);tx=mx2;ty=my2;tz=mz2;}
  if(bz<170||cz<170||bz>1880||bx>3480||bx<-3480||by>4480||by<-4480||cx>3480||cx<-3480||cy>4480||cy<-4480||cz>1880){RF=1;RK=kk;return J-6+4*i/H;}
  if(LOG)LOG(i,[bx,by,bz,vx,vy,vz,wx,wy,wz,cx,cy,cz,ux,uy,uz,-(or*fx+op*rx-oy*px),-(or*fy+op*ry-oy*py),-(or*fz+op*rz-oy*pz),fx,fy,fz,px,py,pz,bt,xt]);
 }
 RF=0;RK=kk;
 // ---- terminal value
 if(kk<2){dx=tx+W.next*(mx2-tx)-bx-W.lead*vx;dy=ty+W.next*(my2-ty)-by-W.lead*vy;dz=tz-bz-W.lead*vz*0.6;J-=Math.sqrt(dx*dx+dy*dy+dz*dz)*W.dist;}
 // predicted relation ball / car: time to contact and lateral miss
 dx=bx-cx;dy=by-cy;dz=bz-cz;dvx=vx-ux;dvy=vy-uy;dvz=vz-uz;
 ds=Math.sqrt(dx*dx+dy*dy+dz*dz);w=dvx*fx+dvy*fy+dvz*fz;m=ds-165;if(m<0)m=0;
 tau=(w+Math.sqrt(w*w+2000*m))/1000;if(tau<0)tau=0;
 // position of ball rel. to car at contact if car thrusts along +forward
 q=dx*fx+dy*fy+dz*fz;ex=dx-q*fx;ey=dy-q*fy;ez=dz-q*fz;
 m=Math.sqrt(ex*ex+ey*ey+ez*ez)-W.lat0;if(m>0)J-=W.off*m*0.01;
 if(q<140)J-=W.off*(140-q)*0.01;
 m=bz-tau*(650*tau*0.5-vz);if(m<450)J-=W.low*(450-m)*0.01;
 if(cz>1500)J-=W.hi*(cz-1500)*0.01; m=bz+(vz>0?vz*vz/1300:0);if(m>1700)J-=W.hi*(m-1700)*0.01;
 return J-belly*W.belly;
}

var C={N:6,NX:40,H:140,NS:8,TS:110,LIM:330000,PB:3,pg:0.5,pg0:0.1,sg:600,wide:1.6,sa:250,sz:180,sw:80,decay:0.97};
var S=new Float64Array(27),QB=new Float64Array(160),X=new Float64Array(160),NB=8,CT=[0,0,0,0,0],BT=0,XT=9,TK=0,STAT=[0,0,0,0];
var gs=0,gh=false;
function gauss(){if(gh){gh=false;return gs;}var u=Math.sqrt(-2*Math.log(1-Math.random())),v=6.283185307*Math.random();gs=u*Math.sin(v);gh=true;return u*Math.cos(v);}
function ctl(){
 var i,j,b=(TK/BL)|0,NQ=8*NB;
 while(B0<b){for(i=0;i<NQ-8;i++)QB[i]=QB[i+8];for(;i<NQ;i++)QB[i]=0;B0++;}
 for(i=0;i<NQ;i++)Q[i]=0;
 S[24]=BT;S[25]=XT;OPC=0;
 var jz=roll(S,C.H,TK),best=jz,bk=RK,bf=RF,o0=FIRST[0],o1=FIRST[1],o2=FIRST[2],o3=FIRST[3],o4=FIRST[4],o5=FIRST[5],o6=FIRST[6],bz=true;
 var nb=C.PB,nn=TK<C.TS?C.NS:C.N,k,J,r,m,st,en;
 for(k=0;(k<nn||(bf>0&&k<C.NX))&&OPC<C.LIM;k++){
  for(i=0;i<NQ;i++)Q[i]=QB[i];
  if(k>0){
   r=Math.random();m=Math.random();m=m<0.3?0.25:m<0.7?1:1.8;if(bf>0&&k>=nn)m*=C.wide;
   if(Math.random()<(bf>0?C.pg:C.pg0)){ // steer the attitude target directly
    st=(Math.random()*nb)|0;en=Math.random()<0.5?st+1:nb;var e=gauss()*C.sg*m,f=gauss()*C.sg*m,g=gauss()*C.sg*m;
    for(j=st;j<en;j++){i=j*8;Q[i+4]+=e;Q[i+5]+=f;Q[i+6]+=g;}
   }
   if(r<0.4){st=(Math.random()*nb)|0;var a=gauss()*C.sa*m,bb=gauss()*C.sa*m,c=gauss()*C.sz*m,d=gauss()*C.sw*m;for(j=st;j<nb;j++){i=j*8;Q[i]+=a;Q[i+1]+=bb;Q[i+2]+=c;Q[i+3]+=d;}}
   else if(r<0.75){st=((Math.random()*nb)|0)*8;Q[st]+=gauss()*C.sa*m;Q[st+1]+=gauss()*C.sa*m;Q[st+2]+=gauss()*C.sz*m;Q[st+3]+=gauss()*C.sw*m;}
   else{for(j=0;j<nb;j++){i=j*8;Q[i]+=gauss()*C.sa*m;Q[i+1]+=gauss()*C.sa*m;Q[i+2]+=gauss()*C.sz*m;Q[i+3]+=gauss()*C.sw*m;}}
   for(j=0;j<nb;j++){i=j*8;if(Q[i]>900)Q[i]=900;if(Q[i]<-900)Q[i]=-900;if(Q[i+1]>900)Q[i+1]=900;if(Q[i+1]<-900)Q[i+1]=-900;if(Q[i+2]>600)Q[i+2]=600;if(Q[i+2]<-600)Q[i+2]=-600;if(Q[i+3]>400)Q[i+3]=400;if(Q[i+3]<-200)Q[i+3]=-200;}
  }
  J=roll(S,C.H,TK);
  if(J>best){best=J;bk=RK;bf=RF;o0=FIRST[0];o1=FIRST[1];o2=FIRST[2];o3=FIRST[3];o4=FIRST[4];o5=FIRST[5];o6=FIRST[6];for(i=0;i<NQ;i++)X[i]=Q[i];bz=false;}
 }
 if(bz){for(i=0;i<NQ;i++)QB[i]=0;}else for(i=0;i<NQ;i++)QB[i]=X[i];
 CT[0]=o0;CT[1]=o1;CT[2]=o2;CT[3]=o3;CT[4]=o4;BT=o5;XT=o6;TK++;STAT[0]=best;STAT[1]=bk;STAT[2]=bf;
}
function rst(){TK=0;B0=0;BT=0;XT=9;for(var i=0;i<160;i++){QB[i]=0;Q[i]=0;}}
var RocketBotModule={bot:{reset:function(m){rst();},step:function(o){
 var c=o.cars[0],b=o.ball,i,B=o.beacons;
 for(i=0;i<3;i++){S[i]=b.pos[i];S[3+i]=b.vel[i];S[6+i]=b.ang_vel[i];S[9+i]=c.pos[i];S[12+i]=c.vel[i];S[15+i]=c.ang_vel[i];S[18+i]=c.forward[i];S[21+i]=c.up[i];TG[i]=B[0][i];TG[3+i]=(B[1]||B[0])[i];}
 ctl();
 return {controls:{throttle:CT[0],steer:0,pitch:CT[1],yaw:CT[2],roll:CT[3],jump:false,boost:CT[4]>0,handbrake:false},intent:{role:"attack",label:""}};
}}};
W.dist=0.0006;W.lead=0.35;W.next=0.05;
