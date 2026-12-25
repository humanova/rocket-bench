var RocketBotModule=(function(){
"use strict";
var CFG={YB:250,JP:0,JS:4,JT:14,JV:0.1,JW:0.45,CF:0.95,CN:45,CTP:0.1,CY:500,CV:500,CD:330,CZ:0,HG:1.2,HR:1,RV:1,RXB:500,SC:1,RX2:0.7,RYB:0.6,REC:1,EXPL:0,RX:0.6,RY:-1000,RZ:920,STEPS:3200,NA:50,NETM:35,NETS:18,OUTM:60,OUTS:35,SS:300,W0:0.35,TREACT:0.3,ARIV:1000,CLKM:0.12,SETA:0.2,SETB:0.5,YREC:0,RYM:0.0,TPEN:0.03,L0:0.1,L1:0.1,L2:0.5,BT:0.5,HT:0.3,RT:20,KP:2.2,KDD:2.6};
var exp=Math.exp,sqrt=Math.sqrt,atan2=Math.atan2,abs=Math.abs,rnd=Math.random,min=Math.min,max=Math.max;
var KD=-Math.log(0.97),GK=650/KD,DT=1/30,D4=1/120;
var TS=2*Math.PI/65536*1000,PT=130*TS,YT=95*TS,RT=400*TS,PD=30*TS,YD=20*TS,RD=50*TS;
var KX=58.2535,KY=41.3497,KZ=17.32955,HX=60.2535,HY=43.3497,HZ=19.32955,OX=13.8757,OZ=20.755,R=91.25,MC=180,MB=30;
var IX=MC/3*(HY*HY+HZ*HZ),IY=MC/3*(HX*HX+HZ*HZ),IZ=MC/3*(HX*HX+HY*HY),IB=0.4*MB*R*R;
var NB=106,BX=new Float64Array(NB),BY=new Float64Array(NB),BZ=new Float64Array(NB),BVX=new Float64Array(NB),BVY=new Float64Array(NB),BVZ=new Float64Array(NB);
// current state
var px,py,pz,vx,vy,vz,fx,fy,fz,ux,uy,uz,wx,wy,wz,burn,debt;   // car
var rpx,rpy,rpz,rvx,rvy,rvz;                                    // rival
var wantF=false,tickNo=0,jumped=false,TP=0.03,touchedLast=false,bwx,bwy,bwz,clock,jMin,jMax,nb;
// first control of the last rollout, and its outcome
var C0=[0,0,0,0,0],out={hit:false,t:0,bx:0,by:0,bz:0,bvx:0,bvy:0,bvz:0,S:0,md:0,kind:0},usedSteps=0;
var ctl_p,ctl_y,ctl_r,ctl_b,ctl_t;
function gauss(){var a=rnd()+rnd()+rnd()+rnd()-2;return a*1.732;}
function curve(s){return s<500?0.65:s<2300?0.65-(s-500)*(0.1/1800):s<4600?0.55-(s-2300)*(0.25/2300):0.3;}

var F=new Float64Array(34),NF=30,NET=null,HN=null;
function feat(X,Y,Z,A,B,C,x,y,z,a,b,c,g1,g2,qx,qy,qz,wa,wb,wc,left,tL,lx,ly,tN,zN,aux){
  F[0]=X/2000;F[1]=Y/2000;F[2]=(Z-1000)/600;F[3]=A/1000;F[4]=B/1500;F[5]=C/800;
  F[6]=x/2000;F[7]=y/2000;F[8]=(z-900)/500;F[9]=a/800;F[10]=b/800;F[11]=c/600;F[12]=g1;F[13]=g2;
  F[14]=(x-X)/300;F[15]=(y-Y)/300;F[16]=(z-Z)/300;F[17]=qx/2000;F[18]=(qy-1300)/1000;F[19]=(qz-900)/500;
  F[20]=wa/800;F[21]=wb/800;F[22]=wc/600;F[23]=left/3;F[24]=tL-1.5;F[25]=lx/2000;F[26]=ly/2500;
  F[27]=(tN>3?3:tN)-0.7;F[28]=(zN>2000?2000:zN)/500-2;F[29]=aux;
}
function net(kind){
  var w=NET[kind-1],W=w[0],V=w[1],n=w[2],s=V[n],j,k=0,h;
  for(j=0;j<n;j++){
    h=W[k+30]+W[k]*F[0]+W[k+1]*F[1]+W[k+2]*F[2]+W[k+3]*F[3]+W[k+4]*F[4]+W[k+5]*F[5]+W[k+6]*F[6]+W[k+7]*F[7]+W[k+8]*F[8]+W[k+9]*F[9]+W[k+10]*F[10]+W[k+11]*F[11]+W[k+12]*F[12]+W[k+13]*F[13]+W[k+14]*F[14]
     +W[k+15]*F[15]+W[k+16]*F[16]+W[k+17]*F[17]+W[k+18]*F[18]+W[k+19]*F[19]+W[k+20]*F[20]+W[k+21]*F[21]+W[k+22]*F[22]+W[k+23]*F[23]+W[k+24]*F[24]+W[k+25]*F[25]+W[k+26]*F[26]+W[k+27]*F[27]+W[k+28]*F[28]+W[k+29]*F[29];
    s+=V[j]*h/(1+(h<0?-h:h));k+=31;
  }
  return 1/(1+exp(-s));
}
/*NETDATA*/NET=[[[-0.028,0.043,-0.239,0.19,-1.059,0.486,0.127,-0.005,-0.342,-0.117,0.632,-0.094,0.108,-0.253,-0.073,1.121,-0.18,0.031,-0.235,-0.179,-0.056,0.107,-0.316,-0.692,0.206,-0.077,-0.686,0.261,0.721,-0.52,-1.046,-0.023,0.23,-0.195,-0.102,-0.935,0.211,-0.007,0.424,0.012,-0.009,0.437,0.038,0.463,-0.044,0.017,0.996,0.103,-0.05,-0.375,-0.211,0.032,-0.477,-0.322,-0.475,0.377,0.069,-0.455,0.077,0.325,-0.545,-0.114,-0.016,-0.082,0.094,-0.061,0.111,-0.562,-0.22,0.077,-0.285,-0.869,-0.273,0.599,-0.682,0.142,-0.376,-0.987,0.465,-0.3,0.211,0.308,0.045,-0.644,0.086,-0.861,-0.184,0.029,-0.347,0.377,0.0,0.648,0.467,-0.185,-0.339,0.211,0.047,0.503,-0.242,-0.044,-0.452,0.458,-0.677,-1.308,0.154,0.078,0.013,-0.303,-0.688,-0.111,-0.225,-0.138,0.052,0.003,0.284,0.308,-0.087,-0.186,-0.018,0.1,0.066,-0.455,-0.934,-0.341,0.04,-0.383,0.205,-0.031,0.872,0.019,-0.087,-0.385,0.015,0.071,-0.481,1.293,-0.207,-0.158,0.15,-1.386,0.2,0.066,0.303,0.279,-0.096,-0.245,0.16,-0.237,-0.74,-0.001,-0.051,0.558,0.069,1.397,-0.184,0.181,-0.065,-0.244,0.109,0.997,-0.369,0.052,-0.279,-0.161,0.78,-0.133,-1.104,-0.178,0.416,0.248,-1.01,0.091,0.23,-0.278,-0.283,-0.22,0.164,-0.02,0.652,-0.105,-0.007,0.549,0.016,-0.214,0.755,0.295,0.177,-0.348,-0.237,0.091,-1.006,-0.125,0.019,-0.574,-0.341,-0.187,-0.081,-0.439,-0.753,-0.073,-0.019,0.472,-0.21,0.013,-0.274,-0.347,-0.038,-0.248,-0.703,0.07,-0.211,0.138,-2.498,0.04,0.304,0.053,0.299,0.125,-0.135,0.311,-0.095,1.496,-1.23,0.092,-0.883,0.336,0.562,-1.646,0.603,-0.753,0.085,0.414,-2.017,0.162,0.1,0.191,0.292,-0.101,0.122,0.121,-0.287,-1.016,0.016,-0.076,-0.003,-0.703,0.036,-0.048,0.042,-0.083,0.228,0.009,-0.66,0.88,0.045,0.544,-0.08,-0.06,0.564,0.943,0.586,0.546,-0.153,1.906,-0.07,-0.003,0.063,-0.428,-0.003,-0.3,-0.115,0.063,0.564,-0.063,-0.202,-0.085,0.399,-0.614,-0.611,0.007,0.62,0.342,-0.011,0.026,-0.363,0.008,0.588,0.543,0.005,-0.159,0.407,0.011,-0.069,-0.005,-0.247,0.11,-0.058,-0.79,0.18,0.021,-0.756,0.031,-0.239,-0.224,0.006,0.798,-0.372,-0.105,-0.564,-0.492,-0.01,0.15,0.387,0.003,0.018,-0.454,-0.14,-0.429,0.209,-0.117,-0.138,0.287,0.301,-0.329,0.024,-0.885,-0.031,-0.054,-0.193,-0.026,-0.022,0.02,-0.119,-0.068,-0.773,0.212,-0.195,0.089,-0.233,-0.534,0.049,-0.026,0.234,-0.376,-0.062,-0.052,0.79,0.095,-0.155,-0.469,0.055,0.085,-0.136,-0.458,0.27,0.029,1.524,-0.471,0.011,0.44,0.168,0.006,-0.229,-0.427,-0.421,1.223,-0.07,0.27,-0.006,0.455,0.6,-0.337,-0.444,-0.238,-0.619,-0.299,-0.433,0.095,0.065,-0.67,-0.743,0.037,0.122,0.485,0.217,0.307,-0.093,0.198,0.202,0.033,-0.006,0.476,0.072,0.341,0.055,0.234,-0.41,0.246,-1.102,0.095,-0.149,0.115,-0.813,0.056,-0.403,0.189,0.099,1.339,-0.772,0.034,-0.619,0.143,0.254,-1.433,0.48,-0.75,-0.085,0.222,-1.963,0.189,0.027,0.06,0.324,-0.075,0.091,0.584,0.055,-1.13,-0.002,0.26,-0.055,-0.268,-0.036,-0.376,-0.196,0.666,0.078,-0.055,0.023,-0.178,-0.003,-0.302,0.658,-0.019,0.717,0.376,-0.437,0.403,-0.041,0.019,0.353,0.087,-0.66,1.401,0.146,0.23,0.761,-0.047,-0.417,0.022,0.275,0.456,0.298,-0.181,0.276,-0.066,0.087,0.592,0.307,1.822,-0.379,-0.195,-0.663,0.289,-0.924,-0.849,-0.655,-0.682,0.124,-0.399,-2.601,-0.164,-0.173,-0.343,-0.403,0.009,0.269,0.538,0.74,-0.032,0.179,0.848,0.002,-0.9,0.452,-0.118,-0.001,0.679,0.527,-0.071,0.27,-0.362,0.001,0.576,0.45,0.047,-0.412,0.072,1.104,0.025,0.004,-0.284,0.048,0.043,0.019,0.696,0.005,-0.095,0.297,0.386,-0.067,-0.024,1.146,-0.282,0.048,0.546,-0.245,-0.098,0.361,-0.332,0.203,-2.136,0.579,0.198,0.048,-0.442,-0.269,1.015,-0.789,0.626,-0.313,-0.195,2.676,0.287,-0.117,0.031,-0.205,-0.003,0.654,-0.421,-1.064,0.299,-0.069,-1.089,0.224,0.762,-0.219,0.137,-0.058,0.182,0.074,0.122,0.163,-0.918,-0.102,0.245,0.265,-0.171,-0.132,0.787,-0.155,-0.097,-0.063,-1.214,0.603,-0.087,0.509,-0.229,-0.095,-0.401,0.635,0.759,-0.485,0.081,0.329,-0.22,-0.202,-0.289,0.279,0.0,0.293,0.14,0.019,0.533,-0.081,0.097,0.397,0.354,0.029,-0.399,-0.086,1.508,-0.108,-0.047,-0.147,0.398,0.001,0.447,0.202,-0.029,0.049,0.468,0.133,-0.138,-0.013,1.479,-0.494,-0.178,0.831,0.521,-0.016,0.312,-0.306,0.102,-0.566,0.112,-0.098,0.675,0.095,-0.084,-0.08,0.087,0.489,-0.548,0.023,0.425,0.341,0.036,-0.899,-0.432,-0.099,-0.481,-0.006,-0.061,-0.037,0.145,-0.063,-0.123,0.359,-1.058,0.069,0.201,0.17,0.268,0.232,0.719,-0.94,0.048,0.018,0.299,-0.004,-0.257,0.085,-0.218,0.231,-0.035,-1.146,0.82,-0.008,-0.38,-0.274,-0.001,0.3,0.358,0.986,-0.745,-0.248,0.037,0.024,-0.212,-0.29,-0.783,-0.04,-0.374,-0.066,0.107,0.73,-0.287,0.027,-0.234,-0.311,-0.015,0.625,-0.839,-0.055,-0.214,-0.034,-0.93,0.152,0.073,-0.373,0.076,0.357,0.357,0.161,-0.098,-0.252,-0.026,0.331,0.2,-0.402,0.233,-1.178,0.035,0.302,-0.05,0.134,-0.386,-0.064,0.055,0.697,0.14,-0.067,-0.24,0.2,0.494,-0.192,-0.005,0.098,0.165,-0.03,-0.049,-0.224,-0.066,-0.17,0.123,0.497,0.125,-0.044,-0.146,-0.051,0.034,-0.357,-0.056,0.025,-0.149,-0.02,0.02,0.48,0.427,0.013,-0.242,-0.108,-0.045,0.277,0.161,0.012,0.453,0.001,-0.077,-0.466,-0.004,0.466,0.402,-0.016,0.77,0.246,0.136,0.394,0.008,0.006,0.535,0.205,0.333,0.521,0.113,0.478,0.433,0.107,0.739,0.295,-0.004,0.026,0.024,-0.017,-0.454,0.206,1.334,0.156,0.084,-0.189,0.165,0.092,0.36,0.304,0.07,0.155,0.67,0.313,0.191,-0.05,1.583,-0.206,-0.415,0.744,-0.837,0.002,-0.413,-0.07,0.012,0.468,0.38,0.0,-0.312,-0.203,-0.027,0.143,0.03,0.025,0.378,-0.015,-0.119,-0.387,0.006,0.639,0.361,-0.022,0.92,0.265,0.297,0.565,0.018,0.016,0.412,0.116,0.415,0.772,-0.084,-0.32,0.435,-0.401,0.024,0.157,0.555,-0.194,-0.055,0.106,-0.288,0.738,-0.167,0.904,0.172,-0.19,-0.59,-0.071,0.846,0.582,0.104,-0.003,0.222,0.227,-0.315,-0.124,0.48,0.09,-0.149,0.523,-0.252,-0.061,0.501,-0.123,0.062,-0.043,-0.12,-0.019,0.803,-0.468,-0.54,0.832,-1.049,0.957,-0.219,-0.168,0.401,0.182,-0.122,0.182,0.182,-0.214,0.355,0.144,0.444,-0.232,0.02,0.276,-0.504,-0.032,-0.315,-0.035,0.083,-0.724,-0.212,-0.036,-1.032,-0.203,-0.256,-0.634,-0.054,0.055,0.397,-0.703,-1.41,-0.004,0.072,0.316,-0.097,0.003,-0.294,-0.392,0.027,-0.092,-0.928,-0.141,-0.26,-0.013,-2.911,0.082,0.326,-0.438,0.159,-0.089,0.126,0.11,-0.29,1.175,-1.195,-0.036,-0.148,0.009,-0.559,-0.422,-0.057,-0.08,0.165,-0.58,-1.707,0.369,-0.058,0.646,0.414,0.146,-0.342,0.305,0.472,-1.001,0.066,0.172,-0.291,-0.64,0.11,0.371,0.025,-0.087,-0.292,-0.071,-0.329,-0.165,0.13,0.173,-0.57,0.719,1.305,-0.684,0.603,-0.115,0.208,0.454,-0.068,0.261,0.146,0.351,0.098,0.255,0.218,-0.5,0.039,0.058,-0.254,0.067,-0.083,0.234,-0.633],[-0.68,-0.651,-1.645,1.007,-1.559,0.599,-0.979,-1.557,1.154,0.808,-0.357,1.031,-0.713,-1.28,-0.998,1.699,0.795,-2.051,-0.909,0.964,-0.489,-1.364,-0.442,-0.554,-0.716,1.308,-0.777,0.567,-0.687,-1.317,-1.172,-0.558,-0.696],32],[[0.204,-0.389,-0.333,0.04,-0.725,0.275,-0.048,-0.222,-0.014,0.088,-1.792,-0.354,-0.898,0.231,-0.154,-0.377,0.127,0.065,-0.531,-1.272,0.03,-0.336,-0.839,-0.274,0.374,-0.047,-0.5,0.33,0.058,-0.505,0.547,-0.071,0.613,0.268,0.319,0.08,0.422,-0.103,0.593,0.251,-0.788,0.132,-0.19,0.291,0.092,-0.136,0.363,0.613,0.116,-1.388,-0.891,-0.022,-0.568,-0.153,0.058,0.84,-0.324,1.3,0.068,2.935,-0.264,-0.346,-0.219,-0.066,-0.66,0.107,-0.629,-0.35,-0.183,-0.322,0.171,-1.061,0.204,-0.576,-0.234,0.129,-0.31,-0.236,0.171,-0.614,-0.472,-0.711,0.147,0.122,-0.523,2.345,-0.077,-0.098,-0.973,-0.035,0.134,-0.214,-0.132,0.203,0.007,-0.58,0.36,0.259,1.134,0.182,0.182,-0.657,-0.138,0.526,0.322,0.287,0.651,-0.023,0.078,0.208,-0.106,-0.949,0.645,0.025,0.789,-0.204,-0.187,1.09,0.079,0.219,0.118,0.547,0.487,0.992,-0.062,0.021,-0.022,0.043,-0.147,-0.008,0.063,0.242,-0.168,-0.066,0.236,0.22,-0.833,0.774,-0.034,0.624,-0.064,-0.021,0.41,-0.89,-0.005,-0.593,0.72,-0.332,-0.015,-0.076,-0.221,0.02,-0.466,0.153,-0.81,-0.049,0.697,-0.422,-0.094,-0.375,0.287,-0.103,0.836,-0.442,0.054,0.785,-0.032,0.062,-0.054,-0.117,1.149,0.154,0.229,-0.038,0.449,-0.145,0.347,0.534,-0.214,-0.242,0.055,0.05,-1.109,-0.254,1.058,0.328,0.079,-0.142,0.387,0.256,0.334,1.147,0.013,-0.06,-0.199,-0.04,0.917,0.017,0.649,-0.066,-0.126,-0.021,-0.643,-0.061,1.295,-0.377,-0.168,0.969,-0.8,-0.371,0.353,-0.06,0.52,-0.622,0.062,0.355,-0.518,0.076,-0.346,0.043,-0.083,-0.176,0.474,-0.185,-0.315,0.064,-0.011,-0.468,-1.273,-0.456,-0.547,0.037,-0.005,0.192,-0.05,-1.011,-0.46,-0.026,-0.876,-0.68,-0.212,0.48,0.072,0.551,1.139,0.983,0.221,0.643,-0.915,0.074,-0.224,-0.977,0.145,-0.086,-0.91,-0.024,-0.163,0.236,0.069,0.078,-0.318,0.114,0.575,-0.042,0.133,1.206,-0.578,0.073,0.184,-0.112,-0.49,0.011,-0.111,-1.889,0.106,0.192,0.03,-0.784,0.76,-0.272,-0.628,0.275,-0.063,-0.106,-0.278,0.014,-0.558,0.252,-0.036,-0.507,0.535,-0.015,0.132,0.126,0.006,-0.006,0.152,1.363,0.017,0.016,1.57,2.711,0.186,-0.39,0.113,-0.45,0.429,-0.653,-0.275,-0.102,-0.0,0.198,0.207,0.149,0.014,-0.029,-0.036,-0.05,0.405,-0.029,-0.093,0.696,0.083,0.103,0.079,-0.636,0.566,0.22,-1.589,-0.652,0.05,0.008,-0.358,-0.279,0.22,-0.192,-0.34,0.048,0.388,-0.996,0.138,-0.093,-0.679,-0.104,0.202,0.472,-0.432,-0.012,-0.936,0.331,0.029,-0.8,0.836,-0.616,0.197,0.171,-1.384,0.169,0.224,-0.625,-0.647,-0.039,0.04,-0.377,-0.436,-0.109,-0.248,-0.378,0.526,-0.515,-0.948,1.374,0.059,0.151,0.463,-0.295,0.368,0.466,-0.02,0.314,0.973,-1.106,-0.552,0.931,-0.213,0.318,0.383,0.34,0.215,-0.073,-0.985,-0.616,0.563,-0.792,-0.149,-0.593,0.772,0.146,0.716,-0.263,0.845,-0.524,-0.845,-0.643,0.168,-0.137,-0.31,0.238,-0.293,-0.523,0.006,0.398,-0.715,0.378,0.812,0.367,-0.169,0.419,-0.474,0.568,-0.518,0.207,-0.432,-0.016,0.116,-0.387,-0.069,-0.23,-0.407,0.321,0.671,-0.683,-1.021,0.092,0.185,-0.527,0.366,-0.173,0.722,-0.57,0.315,-0.75,0.426,0.765,-0.725,0.341,-0.32,0.265,0.178,-1.136,0.437,0.384,-0.303,-0.577,0.062,-0.29,-0.987,-0.485,-0.384,0.089,0.322,0.49,-1.194,-0.757,-0.808,0.089,0.146,0.554,-0.037,-0.632,1.462,0.215,0.325,0.436,0.538,-0.534,-0.183,-0.111,-0.454,0.377,0.608,0.52,-0.347,-0.721,-0.831,-0.221,-0.509,0.415,1.46,0.138,0.05,0.531,-0.271,-0.292,-0.035,-0.818,-0.029,-1.373,-0.851,0.089,-0.764,-0.646,0.239,-0.924,-0.753,0.183,-0.419,-0.053,0.347,-0.609,-0.129,0.377,0.301,-0.052,0.176,0.109,-0.041,0.32,0.767,-0.108,-1.702,-0.102,-1.684,0.716,-1.061,0.205,0.679,-0.034,0.339,-0.531,-0.002,-0.042,0.882,-0.08,0.434,-0.154,0.016,0.236,0.116,0.698,-0.206,0.061,0.366,0.387,0.181,-0.918,-0.23,0.05,-0.124,-0.76,-0.087,0.981,-0.036,0.341,-0.265,0.415,0.147,-1.012,-0.156,-1.34,0.048,0.021,-0.1,-0.231,0.018,-1.416,-0.006,-0.028,-2.276,-0.415,-0.484,0.126,0.103,-1.267,-0.123,0.127,-0.248,-0.241,0.083,0.221,-0.824,-0.279,0.608,0.081,-0.31,0.545,-0.102,0.111,2.142,0.038,-0.747,-0.458,-0.055,-0.071,0.845,-0.045,-0.456,-1.433,-0.036,0.384,-0.272,0.074,-0.595,0.062,0.526,-0.31,-0.153,-0.265,0.901,-0.045,0.765,0.979,-0.247,-0.917,0.131,-0.994,1.063,-1.697,0.419,-0.859,-0.043,0.171,0.168,0.009,0.485,0.845,0.095,0.077,0.281,-0.076,0.05,1.078,-0.34,0.322,0.006,0.313,-0.378,-0.083,0.349,-0.446,-0.063,-1.127,0.076,-0.186,1.235,-0.039,-0.034,0.918,1.226,-0.605,-0.745,0.288,0.446,-0.137,0.464,0.29,-0.86,0.465,0.427,-0.011,0.324,0.584,0.198,-0.045,0.26,0.018,-0.042,0.265,0.403,-0.01,-0.138,0.171,-0.199,0.165,-0.075,-0.555,0.198,-0.919,0.082,-0.599,-1.56,0.376,0.113,0.006,-0.231,0.055,0.279,-0.582,-0.038,-0.211,-0.324,0.006,0.033,0.811,0.008,0.194,-0.041,-0.785,-0.209,-0.003,1.187,-0.351,-0.028,-0.352,0.654,-0.353,-0.946,-0.034,-0.42,0.003,-1.515,0.131,0.406,-0.036,-0.099,-0.06,-0.016,-0.265,0.243,-0.014,-0.051,-0.017,-0.047,-0.435,0.201,0.714,-0.583,-0.018,0.37,0.608,0.008,0.092,-0.042,0.002,-1.17,0.305,-0.055,0.288,0.019,0.064,0.331,0.048,-0.477,-2.087,0.161,1.021,-0.275,0.252,-0.005,-0.334,0.253,1.185,-0.688,0.515,1.409,0.275,0.205,-0.058,0.078,0.81,-0.147,0.397,0.004,0.192,-0.174,0.834,0.579,0.997,-0.05,-0.155,0.546,-0.479,0.048,0.22,-0.664,-0.106,-0.455,0.372,-0.006,0.188,0.187,-0.194,-0.409,0.405,-0.205,-0.087,0.365,-0.173,-0.174,-0.084,-0.435,-0.917,-0.122,-0.193,1.118,-0.014,1.307,0.836,-1.352,0.868,-0.11,0.535,0.667,-0.703,0.348,0.561,0.245,-0.067,0.786,0.376,0.25,0.707,0.206,-0.033,0.634,1.306,-0.787,0.68,-0.155,0.381,-0.414,0.338,0.172,0.237,-0.686,-0.518,-0.558,-0.623,0.034,-0.546,0.639,-0.192,0.801,-0.423,0.796,-0.268,-0.497,-0.718,-0.41,0.346,0.047,0.758,0.128,-0.644,-0.567,0.004,-1.081,-0.149,0.26,0.06,0.146,-0.314,-0.625,-0.419,-0.547,0.745,-0.419,0.439,-0.538,-0.512,-0.808,0.25,-0.483,0.535,0.293,0.01,-0.426,-1.508,0.113,-0.223,0.072,-0.44,-0.111,-0.019,0.216,-0.261,0.192,1.182,-0.35,0.283,0.096,0.315,0.291,-0.892,0.355,0.642,-0.409,-0.514,0.187,-0.251,-0.334,0.815,0.085,-0.505,0.055,0.254,-0.609,-0.666,-0.339,0.109,0.221,0.864,0.008,-0.659,0.87,-0.038,0.146,0.731,-0.027,-0.578,0.915,-0.028,-0.327,-0.017,1.128,-0.173,-0.038,-0.907,0.076,0.025,-0.271,-0.079,-0.653,0.992,-0.04,0.34,-0.065,1.105,-0.908,-1.157,-0.018,0.069,-0.02,0.256,0.947,0.211,0.104,0.226,-0.318,-0.359,0.764,0.621,1.039,0.349,-0.079,0.15,-0.111,0.229,0.376,-0.532,0.27,-0.061,-0.795,-0.836,-0.363,0.757,0.602,1.088,0.375,-0.484,-0.763,-0.075,0.103,0.265,-0.035,0.57,-0.547,0.047,-0.046,0.611,0.072,-0.738,0.495,-0.11,-0.19,-0.129,-0.864,0.65,0.097,-1.36,-0.548,0.068,-0.0,0.002,-0.891,-0.103,-0.095,-0.248,0.173,-0.403,-0.986,1.499],[-1.456,-1.772,2.157,-1.866,1.295,-1.36,-1.668,-1.218,-1.568,1.72,1.404,1.432,-1.005,-1.543,-1.566,-2.049,-2.153,1.851,2.441,-2.544,1.622,-2.077,1.065,1.723,1.595,1.75,-1.276,-0.926,1.269,-1.026,-1.436,1.35,-1.4],32]];
// value of a ball leaving (x,y,z) with v at time t0 (touched by us), car after the hit at c*
function outcome(x,y,z,ax,ay,az,t0,cx,cy,cz,cvx,cvy,cvz,cfy,cfz){
  // time to reach the net
  var pv=1,tN=99,zN=0,e,q,i,t;
  // landing time (z=150)
  var tL=0,zz=z;
  t=(az+sqrt(max(0,az*az+1300*(z-150))))/650;
  for(i=0;i<2;i++){e=exp(-KD*t);q=(1-e)/KD;var zf=z+(az+GK)*q-GK*t-150,zd=(az+GK)*e-GK;t-=zf/min(zd,-50);}
  tL=t;out.tL=tL;
  if(y<0){
    if(ay>20){q=-y/ay;var g=1-KD*q;tN=g>0?-Math.log(g)/KD:99;}
  } else {tN=0;zN=9999;}
  if(tN>=tL){ // stays with us: a set
    out.kind=1;
    var left=clock-t0;
    var tt=min(left-0.2,tL-0.35);
    if(tt<0.5)return -0.6+0.05*max(-2,tt);
    e=exp(-KD*tL);var lx=x+ax*(1-e)/KD,ly=y+ay*(1-e)/KD;
    var ap=z+(az>0?az*az/1300:0);
    if(abs(lx)>2100||ly<-3100||ap>1850)return -0.4-0.0001*(max(0,abs(lx)-2100)+max(0,-3100-ly)+max(0,ap-1850));
    var sv=setValue(x,y,z,ax,ay,az,left,tL,cx,cy,cz,cvx,cvy,cvz);out.S=sv*100;
    if(NET||wantF){var k_=exp(-1.5*t0),kq=(1-k_)/1.5;feat(x,y,z,ax,ay,az,cx,cy,cz,cvx,cvy,cvz,cfy,cfz,rpx+rvx*kq,rpy+rvy*kq,rpz+rvz*kq,rvx*k_,rvy*k_,rvz*k_,left,tL,lx,ly,3,ap,sv);if(NET)return net(1)-(tt<0.8?0.05:0);}
    if(cy>150||cz<250)sv-=0.3;
    return CFG.SETB/(1+exp(-3*(sv-CFG.SETA)))+0.02*sv+0.00002*(ap-1000);
  }
  out.kind=2;
  if(tN>0){e=exp(-KD*tN);q=(1-e)/KD;zN=z+(az+GK)*q-GK*tN;
    pv/=1+exp((CFG.NETM-(zN-700))/CFG.NETS);
    pv/=1+exp((CFG.CLKM-(clock-t0-tN))/0.03);
  }
  // out over the lines / top
  e=exp(-KD*tL);q=(1-e)/KD;
  var q_=q,lx2=abs(x+ax*q),ly2=y+ay*q,tA=az>0?az/650:0,ap2=z+(az>0?az*az/1300:0);
  var ms=min(2200-lx2,3200-ly2,1900-ap2);
  pv/=1+exp((CFG.OUTM-ms)/CFG.OUTS);
  if(zN<700||ms<0)return -0.2+0.25*max(-1,min(0,(zN-700)/800))+0.25*max(-1,min(0,ms/2000));
  // can the rival get it?
  var k=exp(-1.5*t0),dx=rvx*(1-k)/1.5,dy=rvy*(1-k)/1.5,dz=rvz*(1-k)/1.5;
  var qx=rpx+dx,qy=rpy+dy,qz=rpz+dz,wx2=rvx*k,wy2=rvy*k,wz2=rvz*k,S=1500,n=9;
  if(qy<200)qy=200;
  var tS=tN,h=(tL-tN)/n;
  for(i=0;i<=n;i++){t=tS+h*i;e=exp(-KD*t);q=(1-e)/KD;
    var ex=x+ax*q-qx-wx2*t,ey=y+ay*q-qy-wy2*t,ez=z+(az+GK)*q-GK*t-qz-wz2*t;
    // hovering car: thrust above gravity is weaker upwards
    var r=t-CFG.TREACT,re=170;
    if(r>0){var up=ez+325*t*t;re+=0.5*CFG.ARIV*r*r;ez=up;}
    else {ez+=325*t*t*0.5;}
    var d=sqrt(ex*ex+ey*ey+ez*ez)-re;
    if(d<S)S=d;
  }
  out.S=S;
  if(NET||wantF){feat(x,y,z,ax,ay,az,cx,cy,cz,cvx,cvy,cvz,cfy,cfz,qx,qy,qz,wx2,wy2,wz2,clock-t0,tL,x+ax*q_,ly2,tN,zN,S/500);if(NET)return pv*net(2);}
  var w=1/(1+exp(-S/CFG.SS));
  // can we stay in our half afterwards?
  var bad=0,tr=0.22+0.2*(1+cfy),yS=cy+(cvy>0?cvy*tr+cvy*cvy/1700:0);
  var tO=99;
  if(yS>220){ // time until we leave
    tO=cvy>50?(300-cy)/cvy*1.25:99;bad=min(1,(yS-220)/200);}
  var tz=0.2+0.15*(1-cfz),vzz=cvz-650*tz,zS=cz+cvz*tz-325*tz*tz-(vzz<0?vzz*vzz/700:0);
  if(zS<230){var tO2=(cvz+sqrt(max(0,cvz*cvz+1300*(cz-150))))/650*1.2;bad=max(bad,min(1,(230-zS)/200));if(tO2<tO)tO=tO2;}
  var zT=cz+(cvz>0?cvz*0.15+cvz*cvz/1500:0);if(zT>1800)bad=max(bad,min(1,(zT-1800)/150));
  var xS=abs(cx+cvx*0.4)+cvx*cvx/2000;if(xS>2100&&cx*cvx>0)bad=max(bad,min(1,(xS-2100)/200));
  if(bad>0){var win=tO>tL+0.1?w:0; // rally is over before it matters
    w=w*(1-bad)+bad*win*0.9;
    return pv*(CFG.W0*(1-bad)+(1-CFG.W0)*w)-0.02;}
  return pv*(CFG.W0+(1-CFG.W0)*w);
}

// contact: car state (locals) and ball; 120 Hz until they part
var H={};
function contactPhase(x,y,z,a,b,c,f0,f1,f2,u0,u1,u2,w0,w1,w2,bo,X,Y,Z,A,B,C,W0,W1,W2,nt,l0_){
  var r0=u1*f2-u2*f1,r1=u2*f0-u0*f2,r2=u0*f1-u1*f0,last=l0_,got=0,first=-1,since=0;
  for(var k=0;k<nt;k++){
    var d0=X-x,d1=Y-y,d2=Z-z;
    var lx=d0*f0+d1*f1+d2*f2-OX,ly=d0*r0+d1*r1+d2*r2,lz=d0*u0+d1*u1+d2*u2-OZ;
    var qx=lx>KX?KX:lx<-KX?-KX:lx,qy=ly>KY?KY:ly<-KY?-KY:ly,qz=lz>KZ?KZ:lz<-KZ?-KZ:lz;
    var ex=lx-qx,ey=ly-qy,ez=lz-qz,el=sqrt(ex*ex+ey*ey+ez*ez),dist=el-R-2,x0=0,x1=0,x2=0,col=el>1e-6&&dist<2.03;
    if(col&&k>last+1&&H.ne<H.mx){last=k;got++;if(++H.ne>1)H.dm=dist;if(first<0)first=k;
      var l0=A-a,l1=B-b,l2=C-c,s=sqrt(l0*l0+l1*l1+l2*l2);if(s>4600)s=4600;
      var h0=d0,h1=d1,h2=d2*0.35,hl=1/sqrt(h0*h0+h1*h1+h2*h2);h0*=hl;h1*=hl;h2*=hl;
      var kk=(h0*f0+h1*f1+h2*f2)*0.35;h0-=kk*f0;h1-=kk*f1;h2-=kk*f2;hl=s*curve(s)/sqrt(h0*h0+h1*h1+h2*h2);x0=h0*hl;x1=h1*hl;x2=h2*hl;}
    a+=bo*f0*D4;b+=bo*f1*D4;c+=(bo*f2-650)*D4;C-=650*D4;
    if(col){since=0;
      var n0=(ex*f0+ey*r0+ez*u0)/el,n1=(ex*f1+ey*r1+ez*u1)/el,n2=(ex*f2+ey*r2+ez*u2)/el;
      var c0=(qx+OX)*f0+qy*r0+(qz+OZ)*u0+2*n0,c1=(qx+OX)*f1+qy*r1+(qz+OZ)*u1+2*n1,c2=(qx+OX)*f2+qy*r2+(qz+OZ)*u2+2*n2;
      if(got===1&&k===last&&l0_<-8)H.lz=lz;
      var jn=0,j0=0,j1=0,j2=0;
      for(var it=0;it<3;it++){
        // relative velocity at the contact
        var v0=A-R*(W1*n2-W2*n1)-a-(w1*c2-w2*c1),v1=B-R*(W2*n0-W0*n2)-b-(w2*c0-w0*c2),v2=C-R*(W0*n1-W1*n0)-c-(w0*c1-w1*c0);
        var vn=v0*n0+v1*n1+v2*n2;
        // normal
        var t0=c1*n2-c2*n1,t1=c2*n0-c0*n2,t2=c0*n1-c1*n0,g0=(t0*f0+t1*f1+t2*f2),g1=(t0*r0+t1*r1+t2*r2),g2=(t0*u0+t1*u1+t2*u2);
        var m=1/(1/MB+1/MC+g0*g0/IX+g1*g1/IY+g2*g2/IZ);if(it===0&&dist<0){var jp=-dist*0.8*m;X+=n0*jp/MB;Y+=n1*jp/MB;Z+=n2*jp/MB;x-=n0*jp/MC;y-=n1*jp/MC;z-=n2*jp/MC;}var dj=-vn*m;if(jn+dj<0)dj=-jn;jn+=dj;
        // tangential
        var s0=v0-vn*n0,s1=v1-vn*n1,s2=v2-vn*n2,sl=sqrt(s0*s0+s1*s1+s2*s2);
        var dt0=0,dt1=0,dt2=0;
        if(sl>1e-6){s0/=sl;s1/=sl;s2/=sl;var y0=c1*s2-c2*s1,y1=c2*s0-c0*s2,y2=c0*s1-c1*s0,z0=(y0*f0+y1*f1+y2*f2),z1=(y0*r0+y1*r1+y2*r2),z2=(y0*u0+y1*u1+y2*u2);
          var mt=1/(1/MB+1/MC+R*R/IB+z0*z0/IX+z1*z1/IY+z2*z2/IZ),jt=sl*mt,L=2*jn;if(jt>L)jt=L;dt0=-jt*s0;dt1=-jt*s1;dt2=-jt*s2;}
        var J0=dj*n0+dt0,J1=dj*n1+dt1,J2=dj*n2+dt2;
        A+=J0/MB;B+=J1/MB;C+=J2/MB;a-=J0/MC;b-=J1/MC;c-=J2/MC;
        W0-=R*(n1*J2-n2*J1)/IB;W1-=R*(n2*J0-n0*J2)/IB;W2-=R*(n0*J1-n1*J0)/IB;
        t0=c1*J2-c2*J1;t1=c2*J0-c0*J2;t2=c0*J1-c1*J0;g0=(t0*f0+t1*f1+t2*f2)/IX;g1=(t0*r0+t1*r1+t2*r2)/IY;g2=(t0*u0+t1*u1+t2*u2)/IZ;
        w0-=g0*f0+g1*r0+g2*u0;w1-=g0*f1+g1*r1+g2*u1;w2-=g0*f2+g1*r2+g2*u2;
      }
    } else if(got){since++;if(since>=2)break;}
    x+=a*D4;y+=b*D4;z+=c*D4;X+=A*D4;Y+=B*D4;Z+=C*D4;A+=x0;B+=x1;C+=x2;
    // rotate the car
    var o0=w0*D4,o1=w1*D4,o2=w2*D4,p0=o1*f2-o2*f1,p1=o2*f0-o0*f2,p2=o0*f1-o1*f0;f0+=p0;f1+=p1;f2+=p2;
    p0=o1*u2-o2*u1;p1=o2*u0-o0*u2;p2=o0*u1-o1*u0;u0+=p0;u1+=p1;u2+=p2;r0=u1*f2-u2*f1;r1=u2*f0-u0*f2;r2=u0*f1-u1*f0;
  }
  if(got){var wq=W0*W0+W1*W1+W2*W2;if(wq>36){wq=6/sqrt(wq);W0*=wq;W1*=wq;W2*=wq;}}
  H.got=got;H.k=first;H.W0=W0;H.W1=W1;H.W2=W2;H.last=last;H.x=x;H.y=y;H.z=z;H.a=a;H.b=b;H.c=c;H.f0=f0;H.f1=f1;H.f2=f2;H.u0=u0;H.u1=u1;H.u2=u2;H.w0=w0;H.w1=w1;H.w2=w2;H.X=X;H.Y=Y;H.Z=Z;H.A=A;H.B=B;H.C=C;H.k1=k;
}

// fly guided to: at time T be at ball(T)-o with velocity f. Returns the value.
function rollout(T,ox,oy,oz,gx,gy,gz){
  var x=px,y=py,z=pz,a=vx,b=vy,c=vz,f0=fx,f1=fy,f2=fz,u0=ux,u1=uy,u2=uz,w0=wx,w1=wy,w2=wz,bn=burn,db=debt;
  var cL0=CFG.L0,cL1=CFG.L1,cL2=CFG.L2,cBT=CFG.BT;
  var jT=T*30,j0=jT|0;if(j0>nb-2)j0=nb-2;var fr=jT-j0;
  var tx=BX[j0]+(BX[j0+1]-BX[j0])*fr-ox,ty=BY[j0]+(BY[j0+1]-BY[j0])*fr-oy,tz=BZ[j0]+(BZ[j0+1]-BZ[j0])*fr-oz;
  var n=j0+5;if(n>nb-2)n=nb-2;var md=1e9,pen=0;
  out.hit=false;out.kind=0;out.S=0;
  for(var i=0;i<n;i++){
    usedSteps++;
    var tg=T-i*DT;if(tg<0.1)tg=0.1;
    var i1=1/tg,i2=6*i1*i1;
    var e0=tx-x-a*tg,e1=ty-y-b*tg,e2=tz-z-c*tg+325*tg*tg;
    var a0=i2*e0-2*i1*(gx-a),a1=i2*e1-2*i1*(gy-b),a2=i2*e2-2*i1*(gz-c+650*tg);
    // the nose needs time to turn: plan from where we will be by then
    var am0=sqrt(a0*a0+a1*a1+a2*a2)+1,cs=(a0*f0+a1*f1+a2*f2)/am0,Lg=cL0+cL1*(1-cs);if(Lg>cL2*tg)Lg=cL2*tg;
    var pw=cs>0.3?(cs*am0>1058?1058:cs*am0):0,mx=w0*Lg*0.5,my=w1*Lg*0.5,mz=w2*Lg*0.5;
    var h0=(f0+my*f2-mz*f1)*pw,h1=(f1+mz*f0-mx*f2)*pw,h2=(f2+mx*f1-my*f0)*pw-650,hh=0.5*Lg*Lg;
    tg-=Lg;i1=1/tg;i2=6*i1*i1;var a_=a+h0*Lg,b_=b+h1*Lg,c_=c+h2*Lg;
    e0=tx-x-a*Lg-h0*hh-a_*tg;e1=ty-y-b*Lg-h1*hh-b_*tg;e2=tz-z-c*Lg-h2*hh-c_*tg+325*tg*tg;
    a0=i2*e0-2*i1*(gx-a_);a1=i2*e1-2*i1*(gy-b_);a2=i2*e2-2*i1*(gz-c_+650*tg);
    var r0=u1*f2-u2*f1,r1=u2*f0-u0*f2,r2=u0*f1-u1*f0;
    var lf=a0*f0+a1*f1+a2*f2,lr=a0*r0+a1*r1+a2*r2,lu=a0*u0+a1*u1+a2*u2;
    var sr=sqrt(lr*lr+lu*lu)+1e-9,th=atan2(sr,lf),am=sqrt(sr*sr+lf*lf);
    var ep=th*lu/sr,ey=th*lr/sr;
    var wp=-(w0*r0+w1*r1+w2*r2),wy_=w0*u0+w1*u1+w2*u2,wr=-(w0*f0+w1*f1+w2*f2);
    var q=abs(ep),rt=q<0.4?6*q:sqrt(14.4*q);if(rt>5.4)rt=5.4;var cp=((ep<0?-rt:rt)-wp)*2;cp=cp>1?1:cp<-1?-1:cp;
    q=abs(ey);rt=q<0.4?5*q:sqrt(10*q);if(rt>5.4)rt=5.4;var cy=((ey<0?-rt:rt)-wy_)*2.4;cy=cy>1?1:cy<-1?-1:cy;
    var cr=-0.6*wr;cr=cr>1?1:cr<-1?-1:cr;
    var need=lf>cBT*am?lf/1058.33:0;if(need>1.5)need=1.5;
    db+=need;var B;if(bn>0&&bn<3)B=1;else B=db>=0.5?1:0;
    if(B){db-=1;bn++;}else bn=0;if(db<-1.5)db=-1.5;else if(db>1)db=1;
    var thr=lf>0?1:-1;
    if(i===0){ctl_p=cp;ctl_y=cy;ctl_r=cr;ctl_b=B;ctl_t=thr;H.db=db;}
    var ac=(B?1058.33:0)+66.67*thr;
    // ball near? then resolve this frame at 120 Hz
    var X=BX[i],Y=BY[i],Z=BZ[i],s0=X-x,s1=Y-y,s2=Z-z,ds=s0*s0+s1*s1+s2*s2;
    if(ds<90000){
      var s3=BX[i+1]-x-a*DT,s4=BY[i+1]-y-b*DT,s5=BZ[i+1]-z-c*DT;
      var dn=s3*s3+s4*s4+s5*s5;
      if(ds<37000||dn<37000){
        var vs=0,vn=0,th2=i*DT+0.03,o0_=w0+2.5*D4*(-cp*PT*r0+cy*YT*u0),o1_=w1+2.5*D4*(-cp*PT*r1+cy*YT*u1),o2_=w2+2.5*D4*(-cp*PT*r2+cy*YT*u2);
        for(H.mx=2;H.mx>0;H.mx--){
          H.ne=0;H.dm=-9;
          contactPhase(x,y,z,a,b,c,f0,f1,f2,u0,u1,u2,o0_,o1_,o2_,ac,X,Y,Z,BVX[i],BVY[i],BVZ[i],bwx,bwy,bwz,4,-9);
          if(!H.got)break;
          if(H.k1>=4)contactPhase(H.x,H.y,H.z,H.a,H.b,H.c,H.f0,H.f1,H.f2,H.u0,H.u1,H.u2,H.w0,H.w1,H.w2,ac,H.X,H.Y,H.Z,H.A,H.B,H.C,H.W0,H.W1,H.W2,4,H.last-4);
          usedSteps+=12;out.hit=true;out.t=th2;out.bx=H.X;out.by=H.Y;out.bz=H.Z;out.bvx=H.A;out.bvy=H.B;out.bvz=H.C;
          vs+=outcome(H.X,H.Y,H.Z,H.A,H.B,H.C,th2,H.x,H.y,H.z,H.a,H.b,H.c,H.f1,H.f2)-(H.lz<-55?0.3:0);vn++;
          if(H.ne<2||H.dm<1)break;
        }
        if(vn){
          vs/=vn;
          if(CFG.SC&&vs-TP*th2>worst){
            var sv_=out.kind,tl_=out.tL,te=survive();
            if(te<99){ // we will leave: only good if the rally is over by then
              if(sv_===2&&te>tl_+0.05)vs=vs*max(0,2*vs-1)*(info.carry?CFG.CF:0.95);else vs=min(vs,0)-0.05+0.05*te;
            }
          }
          return vs-pen-TP*th2;
        }
      }
    }
    if(ds<md)md=ds;
    // integrate one frame
    var ap=cp*PT-wp*PD*(1-abs(cp)),ay=cy*YT-wy_*YD*(1-abs(cy)),ar=cr*RT-wr*RD;
    var k0=(-ap*r0+ay*u0-ar*f0)*DT,k1=(-ap*r1+ay*u1-ar*f1)*DT,k2=(-ap*r2+ay*u2-ar*f2)*DT;
    var o0=(w0+0.625*k0)*DT,o1=(w1+0.625*k1)*DT,o2=(w2+0.625*k2)*DT;w0+=k0;w1+=k1;w2+=k2;
    var wl=w0*w0+w1*w1+w2*w2;if(wl>30.25){wl=5.5/sqrt(wl);w0*=wl;w1*=wl;w2*=wl;}
    var p0=o1*f2-o2*f1,p1=o2*f0-o0*f2,p2=o0*f1-o1*f0;
    var g0=f0+p0+0.5*(o1*p2-o2*p1),g1=f1+p1+0.5*(o2*p0-o0*p2),g2=f2+p2+0.5*(o0*p1-o1*p0);
    p0=o1*u2-o2*u1;p1=o2*u0-o0*u2;p2=o0*u1-o1*u0;
    u0+=p0+0.5*(o1*p2-o2*p1);u1+=p1+0.5*(o2*p0-o0*p2);u2+=p2+0.5*(o0*p1-o1*p0);
    var gl=1/sqrt(g0*g0+g1*g1+g2*g2);g0*=gl;g1*=gl;g2*=gl;
    var m0=ac*(0.6*f0+0.4*g0)*DT,m1=ac*(0.6*f1+0.4*g1)*DT,m2=(ac*(0.6*f2+0.4*g2)-650)*DT;
    f0=g0;f1=g1;f2=g2;gl=u0*f0+u1*f1+u2*f2;u0-=gl*f0;u1-=gl*f1;u2-=gl*f2;gl=1/sqrt(u0*u0+u1*u1+u2*u2);u0*=gl;u1*=gl;u2*=gl;
    x+=(a+0.625*m0)*DT;y+=(b+0.625*m1)*DT;z+=(c+0.625*m2)*DT;a+=m0;b+=m1;c+=m2;
    if(y>260)pen+=0.1;if(z<200||z>1860)pen+=0.1;if(x>2150||x<-2150||y<-3150)pen+=0.1;
    if(pen>0.6)break;
  }
  md=sqrt(md);out.md=md;
  return -1-0.0004*md-pen;
}
// fly back to the ready spot; several ways are simulated, the one that keeps us in court wins
function simHover(tx,ty,tz,kp,kd,mode,n){
  var x=px,y=py,z=pz,a=vx,b=vy,c=vz,f0=fx,f1=fy,f2=fz,u0=ux,u1=uy,u2=uz,w0=wx,w1=wy,w2=wz,bn=burn,db=debt,cost=0,YB=CFG.YB;
  for(var i=0;i<n;i++){
    usedSteps++;
    var a0=kp*(tx-x)-kd*a,a1=kp*(ty-y)-kd*b,a2=kp*(tz-z)-kd*c+650,hm,k;
    if(a2>1058)a2=1058;if(a2<-900)a2=-900;hm=sqrt(a0*a0+a1*a1);
    if(mode===0){k=sqrt(max(0,1119400-a2*a2));if(hm>k){k/=hm;a0*=k;a1*=k;}}          // height first
    else if(mode===1){if(hm>1000){k=1000/hm;a0*=k;a1*=k;hm=1000;}k=sqrt(1119400-hm*hm);if(a2>k)a2=k;} // brake first
    else if(hm>750){k=750/hm;a0*=k;a1*=k;}
    var am=sqrt(a0*a0+a1*a1+a2*a2);if(am<200){a2+=a2<0?-200:200;}
    var r0=u1*f2-u2*f1,r1=u2*f0-u0*f2,r2=u0*f1-u1*f0;
    var lf=a0*f0+a1*f1+a2*f2,lr=a0*r0+a1*r1+a2*r2,lu=a0*u0+a1*u1+a2*u2;
    var sr=sqrt(lr*lr+lu*lu)+1e-9,th=atan2(sr,lf);am=sqrt(sr*sr+lf*lf);
    var ep=th*lu/sr,ey=th*lr/sr,wp=-(w0*r0+w1*r1+w2*r2),wy_=w0*u0+w1*u1+w2*u2,wr=-(w0*f0+w1*f1+w2*f2);
    var q=abs(ep),rt=q<0.4?6*q:sqrt(14.4*q);if(rt>5.4)rt=5.4;var cp=((ep<0?-rt:rt)-wp)*2;cp=cp>1?1:cp<-1?-1:cp;
    q=abs(ey);rt=q<0.4?5*q:sqrt(10*q);if(rt>5.4)rt=5.4;var cy=((ey<0?-rt:rt)-wy_)*2.4;cy=cy>1?1:cy<-1?-1:cy;
    var cr=-0.6*wr;cr=cr>1?1:cr<-1?-1:cr;
    var need=lf>0.5*am?lf/1058.33:0;if(need>1.5)need=1.5;
    db+=need;var B;if(bn>0&&bn<3)B=1;else B=db>=0.5?1:0;
    if(B){db-=1;bn++;}else bn=0;if(db<-1.5)db=-1.5;else if(db>1)db=1;
    var thr=lf>0?1:-1;
    if(i===0){ctl_p=cp;ctl_y=cy;ctl_r=cr;ctl_b=B;ctl_t=thr;H.db=db;}
    var ac=(B?1058.33:0)+66.67*thr;
    var ap=cp*PT-wp*PD*(1-abs(cp)),ay=cy*YT-wy_*YD*(1-abs(cy)),ar=cr*RT-wr*RD;
    var k0=(-ap*r0+ay*u0-ar*f0)*DT,k1=(-ap*r1+ay*u1-ar*f1)*DT,k2=(-ap*r2+ay*u2-ar*f2)*DT;
    var o0=(w0+0.625*k0)*DT,o1=(w1+0.625*k1)*DT,o2=(w2+0.625*k2)*DT;w0+=k0;w1+=k1;w2+=k2;
    var wl=w0*w0+w1*w1+w2*w2;if(wl>30.25){wl=5.5/sqrt(wl);w0*=wl;w1*=wl;w2*=wl;}
    var p0=o1*f2-o2*f1,p1=o2*f0-o0*f2,p2=o0*f1-o1*f0;
    var g0=f0+p0+0.5*(o1*p2-o2*p1),g1=f1+p1+0.5*(o2*p0-o0*p2),g2=f2+p2+0.5*(o0*p1-o1*p0);
    p0=o1*u2-o2*u1;p1=o2*u0-o0*u2;p2=o0*u1-o1*u0;
    u0+=p0+0.5*(o1*p2-o2*p1);u1+=p1+0.5*(o2*p0-o0*p2);u2+=p2+0.5*(o0*p1-o1*p0);
    var gl=1/sqrt(g0*g0+g1*g1+g2*g2);g0*=gl;g1*=gl;g2*=gl;
    var m0=ac*(0.6*f0+0.4*g0)*DT,m1=ac*(0.6*f1+0.4*g1)*DT,m2=(ac*(0.6*f2+0.4*g2)-650)*DT;
    f0=g0;f1=g1;f2=g2;gl=u0*f0+u1*f1+u2*f2;u0-=gl*f0;u1-=gl*f1;u2-=gl*f2;gl=1/sqrt(u0*u0+u1*u1+u2*u2);u0*=gl;u1*=gl;u2*=gl;
    x+=(a+0.625*m0)*DT;y+=(b+0.625*m1)*DT;z+=(c+0.625*m2)*DT;a+=m0;b+=m1;c+=m2;
    var v_=0;
    if(y>YB)v_=y-YB;else if(y<-3150)v_=-3150-y;if(x>2150)v_+=x-2150;else if(x<-2150)v_-=x+2150;if(z<190)v_+=190-z;else if(z>1860)v_+=z-1860;
    if(v_>0){if(H.tv===99)H.tv=i*DT;cost+=(400+4*v_)/(6+i);if(v_>60)cost+=3000/(6+i);}
  }
  H.vc=cost;
  return cost+0.1*sqrt((x-tx)*(x-tx)+(y-ty)*(y-ty)+(z-tz)*(z-tz))+0.05*sqrt(a*a+b*b+c*c);
}
// can the car stay in court after the hit in H? returns the time until it leaves (99 = stays)
function survive(){
  var s=[px,py,pz,vx,vy,vz,fx,fy,fz,ux,uy,uz,wx,wy,wz,burn,debt,ctl_p,ctl_y,ctl_r,ctl_b,ctl_t,H.db],best=0;
  px=H.x;py=H.y;pz=H.z;vx=H.a;vy=H.b;vz=H.c;fx=H.f0;fy=H.f1;fz=H.f2;ux=H.u0;uy=H.u1;uz=H.u2;wx=H.w0;wy=H.w1;wz=H.w2;burn=0;debt=0;
  for(var m=0;m<2&&best<99;m++){H.tv=99;simHover(px*0.6,min(-500,py),950,2.2,2.6,m,30);if(H.tv>best)best=H.tv;}
  px=s[0];py=s[1];pz=s[2];vx=s[3];vy=s[4];vz=s[5];fx=s[6];fy=s[7];fz=s[8];ux=s[9];uy=s[10];uz=s[11];wx=s[12];wy=s[13];wz=s[14];burn=s[15];debt=s[16];ctl_p=s[17];ctl_y=s[18];ctl_r=s[19];ctl_b=s[20];ctl_t=s[21];H.db=s[22];
  return best;
}
function recover(tx,ty,tz){
  var best=1e9,c=null,v;usedSteps=0;
  v=simHover(tx,ty,tz,CFG.KP,CFG.KDD,2,36);
  if(v<best){best=v;c=[ctl_p,ctl_y,ctl_r,ctl_b,ctl_t,H.db];}
  var bad0=H.vc>0;var sp=abs(vx)+abs(vy)+abs(vz);
  if(v>70||sp>500)for(var m=0;m<3;m++)for(var g=0;g<3;g++){
    if(m===2&&g===0)continue;
    v=simHover(tx,ty,tz,g===0?2.2:g===1?1:3.5,g===0?2.6:g===1?3:2.2,m,36)+1;
    if(v<best){best=v;c=[ctl_p,ctl_y,ctl_r,ctl_b,ctl_t,H.db];}
    if(m<2&&g===0&&bad0){v=0.1*sqrt((px-tx)*(px-tx)+(py-ty)*(py-ty))+simHover(px*0.8,min(-300,py),max(400,pz),1.5,3,m,36)+15;if(v<best){best=v;c=[ctl_p,ctl_y,ctl_r,ctl_b,ctl_t,H.db];}}
  }
  ctl_p=c[0];ctl_y=c[1];ctl_r=c[2];ctl_b=c[3];ctl_t=c[4];H.db=c[5];info.rc=best;
}
// hover / go to a point with the same attitude controller (one step only)
function hover(tx,ty,tz,kp,kd){
  var a0=kp*(tx-px)-kd*vx,a1=kp*(ty-py)-kd*vy,a2=kp*(tz-pz)-kd*vz;
  var hm=sqrt(a0*a0+a1*a1);if(hm>700){a0*=700/hm;a1*=700/hm;}if(a2>500)a2=500;if(a2<-450)a2=-450;a2+=650;
  steer(a0,a1,a2);
}
function steer(a0,a1,a2){
  var r0=uy*fz-uz*fy,r1=uz*fx-ux*fz,r2=ux*fy-uy*fx;
  var lf=a0*fx+a1*fy+a2*fz,lr=a0*r0+a1*r1+a2*r2,lu=a0*ux+a1*uy+a2*uz;
  var sr=sqrt(lr*lr+lu*lu)+1e-9,th=atan2(sr,lf),am=sqrt(sr*sr+lf*lf),ep=th*lu/sr,ey=th*lr/sr;
  var wp=-(wx*r0+wy*r1+wz*r2),wy_=wx*ux+wy*uy+wz*uz,wr=-(wx*fx+wy*fy+wz*fz);
  var q=abs(ep),rt=q<0.4?6*q:sqrt(14.4*q);if(rt>5.4)rt=5.4;var cp=((ep<0?-rt:rt)-wp)*2;
  q=abs(ey);rt=q<0.4?5*q:sqrt(10*q);if(rt>5.4)rt=5.4;var cy=((ey<0?-rt:rt)-wy_)*2.4;
  ctl_p=max(-1,min(1,cp));ctl_y=max(-1,min(1,cy));ctl_r=max(-1,min(1,-0.6*wr));
  var need=lf>0.5*am?lf/1058.33:0;if(need>1.5)need=1.5;
  var db=debt+need,B;if(burn>0&&burn<3)B=1;else B=db>=0.5?1:0;if(B)db-=1;if(db<-1.5)db=-1.5;else if(db>1)db=1;
  ctl_b=B;ctl_t=lf>0?1:-1;H.db=db;
}
// cheap guess for a candidate, without flying it
function guess(p){
  var T=p[0],i=(T*30)|0;if(i>nb-2)i=nb-2;
  var X=BX[i],Y=BY[i],Z=BZ[i];
  var tx=X-p[1],ty=Y-p[2],tz=Z-p[3];
  if(ty>230||tz<230||tz>1820)return -3;
  var i1=1/T,e0=6*(tx-px-vx*T)*i1*i1,e1=6*(ty-py-vy*T)*i1*i1,e2=6*(tz-pz-vz*T)*i1*i1+1950;
  var g0=2*(p[4]-vx)*i1,g1=2*(p[5]-vy)*i1,g2=2*(p[6]-vz)*i1+1300;
  var a0=e0-g0,a1=e1-g1,a2=e2-g2,A=sqrt(a0*a0+a1*a1+a2*a2),b0=2*g0-e0,b1=2*g1-e1,b2=2*g2-e2,B=sqrt(b0*b0+b1*b1+b2*b2);
  // turning time towards the first thrust
  var cs=(a0*fx+a1*fy+a2*fz)/(A+1),inf=max(0,A-950)/1000+max(0,B-1000)/1000+(1-cs)*0.12/T;
  cs=(a0*b0+a1*b1+a2*b2)/(A*B+1);inf+=(1-cs)*0.08/T;
  if(inf>3)return -2-inf;
  var l=1/sqrt(p[1]*p[1]+p[2]*p[2]+p[3]*p[3]),n0=p[1]*l,n1=p[2]*l,n2=p[3]*l;
  var r0=p[4]-BVX[i],r1=p[5]-BVY[i],r2=p[6]-BVZ[i],s=sqrt(r0*r0+r1*r1+r2*r2),vn=r0*n0+r1*n1+r2*n2;if(vn<=0)return -3;
  var h2=n2*0.35,hl=s*curve(s)/sqrt(n0*n0+n1*n1+h2*h2);
  var bl=1/(B+1);
  return outcome(X,Y,Z,BVX[i]+0.84*vn*n0+n0*hl,BVY[i]+0.84*vn*n1+n1*hl,BVZ[i]+0.84*vn*n2+h2*hl,T,tx,ty,tz,p[4]-0.14*vn*n0,p[5]-0.14*vn*n1,p[6]-0.14*vn*n2,b1*bl,b2*bl)-inf*0.6-TP*T;
}
// contact offset and arrival velocity that send the ball X.. (velocity A..) off with V..
function inverse(T,A,B,C,V0,V1,V2,L,k){
  var d0=V0-A,d1=V1-B,d2=V2-C,e2=d2*1.37,l=1/sqrt(d0*d0+d1*d1+e2*e2),n0=d0*l,n1=d1*l,n2=e2*l;
  var s=sqrt(d0*d0+d1*d1+d2*d2)*k;
  return [T,n0*L,n1*L,n2*L,A+n0*s,B+n1*s,C+n2*s];
}
function sample(){
  var j=jMin+rnd()*(jMax-jMin),T=max(0.12,j*DT),i=j|0;if(i>nb-2)i=nb-2;
  var X=BX[i],Y=BY[i],Z=BZ[i],p,V0,V1,V2,L=145+rnd()*20,k=1/(1.42+0.16*rnd());
  if(rnd()<(touchedLast||clock>2.8?0.7:0.85)&&Y<100){ // over the net
    var sp=700+rnd()*rnd()*2600,gx=(rnd()*2-1)*2000,gy=600+rnd()*2400,dx=gx-X,dy=gy-Y,dl=1/sqrt(dx*dx+dy*dy);
    V0=dx*dl*sp;V1=dy*dl*sp;var tn=max(0.03,-Y/V1),zt=745+rnd()*rnd()*700;
    V2=(zt-Z)/tn+325*tn;
  } else if(Y>=0){V0=gauss()*700;V1=300+rnd()*2500;V2=gauss()*600-300;}
  else { // a set
    var ap=1000+rnd()*800;V2=sqrt(max(10000,1300*(ap-Z)));var tl=(V2+sqrt(V2*V2+1300*max(0,Z-600)))/650;
    V0=(X*(0.3+0.7*rnd())-X)/tl+gauss()*100;V1=(-(200+rnd()*1700)-Y)/tl;
  }
  return inverse(T,BVX[i],BVY[i],BVZ[i],V0,V1,V2,L,k);
}
// how good a chance does a set (ball x.., velocity a..) give a car at c.. (velocity v..)?
function setValue(x,y,z,ax,ay,az,left,tL,c0,c1,c2,v0,v1,v2){
  var best=-4;
  for(var m=0;m<5;m++){
    var t=0.7+0.4*m;if(t>left-0.15||t>tL-0.25)break;
    var e=exp(-KD*t),q=(1-e)/KD,X=x+ax*q,Y=y+ay*q,Z=z+(az+GK)*q-GK*t;
    if(Z<250||Y>-60)continue;
    var A=ax*e,B=ay*e,C=(az+GK)*e-GK;
    for(var h=0;h<3;h++){
      var V=h===2?250:h?2300:1400,tn=-Y/V,W=h===2?650:(800-Z)/tn+325*tn;if(W>1000)continue;
      var d0=-A-X*0.3,d1=V-B,d2=W-C,e2=d2*1.37,l=1/sqrt(d0*d0+d1*d1+e2*e2),n0=d0*l,n1=d1*l,n2=e2*l,s=sqrt(d0*d0+d1*d1+d2*d2)*0.67;
      var g0=A+n0*s,g1=B+n1*s,g2=C+n2*s,tx=X-n0*155,ty=Y-n1*155,tz=Z-n2*155;if(tz>1800)continue;
      var i1=1/t,i2=6*i1*i1,E0=i2*(tx-c0-v0*t),E1=i2*(ty-c1-v1*t),E2=i2*(tz-c2-v2*t)+1950;
      var G0=2*(g0-v0)*i1,G1=2*(g1-v1)*i1,G2=2*(g2-v2)*i1+1300;
      var a0=E0-G0,a1=E1-G1,a2=E2-G2,b0=2*G0-E0,b1=2*G1-E1,b2=2*G2-E2;
      var P=sqrt(a0*a0+a1*a1+a2*a2),Q=sqrt(b0*b0+b1*b1+b2*b2);
      var inf=(P>900?(P-900)/900:0)+(Q>950?(Q-950)/900:0)+(1-(a0*b0+a1*b1+a2*b2)/(P*Q+1))*0.1;
      // height over the net line and closeness make a smash
      var ql=0.45*min(1,(Z-600)/900)+0.35*max(0,1+Y/2400)+(h===1?0.2:0)-inf;if(h===2)ql=0.25*min(1,(Z-300)/900)+0.15*max(0,1+Y/2400)-0.1-inf;
      if(ql>best)best=ql;
    }
  }
  return best;
}
function mutate(p,k){
  var q=p.slice();
  q[0]=max(0.05,q[0]+gauss()*0.12*k*(rnd()<0.6?1:0));
  if(rnd()<0.7){q[1]+=gauss()*35*k;q[2]+=gauss()*25*k;q[3]+=gauss()*35*k;}
  if(rnd()<0.7){q[4]+=gauss()*250*k;q[5]+=gauss()*300*k;q[6]+=gauss()*250*k;}
  return q;
}
var pool=[],info={},worst=-9;
function plan(){
  usedSteps=0;worst=-9;
  var i,c,v,cand=[],budget=tickNo>450?min(2200,CFG.STEPS):CFG.STEPS;
  // elites from the previous step (their T has been shifted)
  for(i=0;i<pool.length;i++){var e=pool[i];if(e.p[0]<0.02)e.p[0]=0.02;e.v=rollout(e.p[0],e.p[1],e.p[2],e.p[3],e.p[4],e.p[5],e.p[6]);keep(e);}
  pool.sort(function(a,b){return b.v-a.v;});if(pool.length>4)pool.length=4;
  var good=pool.length&&pool[0].v>0.2;
  var tb=pool.length?pool[0].p[0]:1;
  if(jMax>jMin&&(tb>0.15||!good)){
    var na=good?CFG.NA*0.6:CFG.NA*2;
    for(i=0;i<na;i++){c=sample();v=guess(c);if(v>-9||cand.length<8)cand.push({p:c,v:v});}
    cand.sort(function(a,b){return b.v-a.v;});
    var gl=good?budget*0.3:budget*0.6;
    for(i=0;i<cand.length&&usedSteps<gl;i++){c=cand[i].p;v=rollout(c[0],c[1],c[2],c[3],c[4],c[5],c[6]);var o={p:c,v:v};keep(o);pool.push(o);}
    pool.sort(function(a,b){return b.v-a.v;});if(pool.length>5)pool.length=5;
  }
  if(!pool.length)return null;
  worst=pool.length<5?-9:pool[pool.length-1].v;
  i=0;var lim=110;
  while(usedSteps<budget&&lim-->0){
    var w=rnd(),s=pool[w<0.65||pool.length<2?0:w<0.85||pool.length<3?1:(rnd()*pool.length)|0];
    var k=rnd();k=k<0.35?1:k<0.7?0.35:0.1;
    c=mutate(s.p,k);v=rollout(c[0],c[1],c[2],c[3],c[4],c[5],c[6]);
    if(v>pool[pool.length-1].v||pool.length<5){o={p:c,v:v};keep(o);pool.push(o);pool.sort(function(a,b){return b.v-a.v;});if(pool.length>5)pool.length=5;worst=pool.length<5?-9:pool[4].v;}
  }
  worst=-9;
  if(CFG.EXPL>0&&rnd()<CFG.EXPL)return pool[(rnd()*pool.length)|0];
  return pool[0];
}
function keep(o){o.c=[ctl_p,ctl_y,ctl_r,ctl_b,ctl_t,H.db];o.o={hit:out.hit,t:out.t,S:out.S,kind:out.kind,v:[out.bvx,out.bvy,out.bvz],b:[out.bx,out.by,out.bz]};}
function cl(x){return x>1?1:x<-1?-1:x;}
return {
 CFG:CFG,_t:{contactPhase:contactPhase,H:H,F:F,setNet:function(n){NET=n;},
  feats:function(b,c,r,left){wantF=true;var sN=NET;NET=null;rpx=r[0];rpy=r[1];rpz=r[2];rvx=r[3];rvy=r[4];rvz=r[5];clock=left;out.kind=0;for(var i=0;i<30;i++)F[i]=NaN;
   outcome(b[0],b[1],b[2],b[3],b[4],b[5],0,c[0],c[1],c[2],c[3],c[4],c[5],c[6],c[7]);wantF=false;NET=sN;return out.kind;}},info:info,
 bot:{
  reset:function(m){pool=[];burn=0;debt=0;},
  step:function(o){
    var me=o.cars[0],rv=o.cars[1],i,t;if(me.id!==o.my_car_id){me=o.cars[1];rv=o.cars[0];}
    if(o.tick===0){pool=[];burn=0;debt=0;}
    px=me.pos[0];py=me.pos[1];pz=me.pos[2];vx=me.vel[0];vy=me.vel[1];vz=me.vel[2];fx=me.forward[0];fy=me.forward[1];fz=me.forward[2];
    ux=me.up[0];uy=me.up[1];uz=me.up[2];wx=me.ang_vel[0];wy=me.ang_vel[1];wz=me.ang_vel[2];
    if(rv){rpx=rv.pos[0];rpy=rv.pos[1];rpz=rv.pos[2];rvx=rv.vel[0];rvy=rv.vel[1];rvz=rv.vel[2];}
    var b=o.ball,vo=o.volley;touchedLast=vo.touched_last;tickNo=o.tick;clock=vo.clock;bwx=b.ang_vel[0];bwy=b.ang_vel[1];bwz=b.ang_vel[2];
    var X=b.pos[0],Y=b.pos[1],Z=b.pos[2],A=b.vel[0],B=b.vel[1],C=b.vel[2];
    jMin=-1;jMax=-1;nb=NB;var cross=-1,zc=0,state=0,end=0;
    var onMine=Y<0;
    for(i=0;i<NB;i++){t=i*DT;var e=exp(-KD*t),q=(1-e)/KD;
      BX[i]=X+A*q;BY[i]=Y+B*q;BZ[i]=Z+(C+GK)*q-GK*t;BVX[i]=A*e;BVY[i]=B*e;BVZ[i]=(C+GK)*e-GK;
      if(!end){
        if(i>0&&cross<0&&(BY[i-1]<0)!==(BY[i]<0)){cross=i;zc=BZ[i];}
        if(BZ[i]<150){end=1;nb=max(i+1,4);}
        else if(BZ[i]>1900||abs(BX[i])>2200||abs(BY[i])>3200){end=2;nb=max(i+1,4);}
        if(BY[i]<200&&BZ[i]>190){if(jMin<0)jMin=i;jMax=i;}
      }
      if(end&&i>nb+2)break;
    }
    var mineEnd=BY[min(nb-1,NB-1)]<0;
    var want=jMax>jMin&&jMax>=2;
    if(!vo.touched_last){ // the rival hit it: is it a fault of theirs?
      if(end===2)want=false;
      if(!onMine&&cross>=0&&zc<692)want=false;
      if(!onMine&&!mineEnd)want=false;
      if(onMine&&cross>=0&&zc<692)want=false;
    } else {
      if(!mineEnd&&cross>=0&&zc>712&&end===1)want=false; // our shot is on its way
      if(!onMine&&!mineEnd)want=false;
    }
    // the rival still has the ball: do not run after a path that will change
    var hold=0;
    if(!onMine&&rv&&want){
      var hd=99;
      for(i=0;i<18&&i<nb;i+=2){t=i*DT;var qx=rpx+rvx*t-BX[i],qy=rpy+rvy*t-BY[i],qz=rpz+rvz*t-BZ[i],qd=sqrt(qx*qx+qy*qy+qz*qz)-190-250*t*t*4;if(BY[i]>-330&&qd<0){hd=t;break;}}
      if(hd<CFG.HT)hold=1;
    }
    // the rival carries the ball along the net: it will still be there, go and hit it
    var carry=0;
    if(rv&&!vo.touched_last&&Y>-450&&Y<CFG.CY&&abs(B)<CFG.CV&&Z>720){
      var cx_=rpx-X,cy_=rpy-Y,cz_=rpz-Z;
      if(cx_*cx_+cy_*cy_+cz_*cz_<CFG.CD*CFG.CD&&cz_<0)carry=1;
    }
    TP=carry?CFG.CTP:CFG.TPEN;if(carry){
      nb=CFG.CN;jMin=-1;jMax=-1;end=0;
      for(i=0;i<nb;i++){t=i*DT;var tb=t<0.2?t:0.2;
        if(i>6){BX[i]=X+A*t;BY[i]=Y+B*(t<0.8?t:0.8+(t-0.8)*0.3);BZ[i]=BZ[6]+(Z+CFG.CZ-BZ[6])*min(1,(i-6)/10);BVX[i]=A;BVY[i]=B;BVZ[i]=0;}
        if(BY[i]<230){if(jMin<0)jMin=i;jMax=i;}}
      want=jMax>jMin&&jMax>=2;hold=0;
    }
    info.carry=carry;
    if(hold&&!CFG.HG)want=false;
    // clock
    var lim=(onMine?clock:carry?99:(cross>0?cross*DT+max(2,7-0.5*(vo.crossings+1)):99))*30;
    if(!onMine)clock=lim/30;
    if(jMax>lim)jMax=lim;
    info.w=[want,jMin,jMax,nb,end,mineEnd,zc|0].join();
    var jump=false;if(o.tick===0)jumped=false;
    var res=null;
    if(want){
      if(jMin<2)jMin=2;if(jMax<3)jMax=3;
      res=plan();
      if(CFG.JP&&o.tick>=CFG.JS&&o.tick<=CFG.JT&&onMine&&me.has_flip&&vo.crossings===0&&!jumped&&(!res||res.v<CFG.JV)){
        var k0=pool,pa=null;vx+=291.667*ux;vy+=291.667*uy;vz+=291.667*uz;pool=[];pa=plan();
        if(pa&&pa.v>CFG.JW){res=pa;jump=true;jumped=true;}else {pool=k0;vx=me.vel[0];vy=me.vel[1];vz=me.vel[2];}
      }
      if(hold&&res&&CFG.HG&&(res.p[0]>CFG.HG||res.v<-1))res=null;
    } else pool=[];
    if(res){var c=res.c;ctl_p=c[0];ctl_y=c[1];ctl_r=c[2];ctl_b=c[3];ctl_t=c[4];debt=c[5];info.v=res.v;info.o=res.o;info.p=res.p;info.n=usedSteps;}
    else {
      info.v=-9;info.o=null;
      i=min(CFG.RT,nb-1);
      var tx,ty,li=0;
      while(li<nb-1&&(BZ[li]>850||BVZ[li]>0))li++;
      if(BY[li]<200&&!vo.touched_last&&!(hold&&CFG.HR)){tx=CFG.RX2*max(-1700,min(1700,BX[li]));ty=CFG.RY+CFG.RYB*(max(-1900,min(-300,BY[li]-150))-CFG.RY);}
      else {tx=vo.touched_last?CFG.RX*BX[i]+0.5*CFG.RXB:CFG.RX*X+CFG.RV*A+CFG.RXB;tx=max(-1500,min(1500,tx));ty=CFG.RY;}
      if(CFG.REC)recover(tx,ty,CFG.RZ);else hover(tx,ty,CFG.RZ,CFG.KP,CFG.KDD);debt=H.db;
    }
    if(jump){ctl_p=0;ctl_y=0;ctl_r=0;}
    burn=ctl_b?burn+1:0;
    for(i=0;i<pool.length;i++)pool[i].p[0]-=DT;
    return {controls:{throttle:ctl_t,steer:0,pitch:cl(ctl_p),yaw:cl(ctl_y),roll:cl(ctl_r),jump:jump,boost:!!ctl_b,handbrake:false},intent:{role:"attack",label:"v"}};
  }
 }
};
})();
