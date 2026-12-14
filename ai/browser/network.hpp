// 端末で1局だけ指す推論。自己対局のネットから教師・学習用の枝を除いたもの。
// 3x3 は Winograd F(2x2,3x3)。入出力はマスごとに連続。重みは出力8本ずつを並べる。
#pragma once
#include <wasm_simd128.h>
#include <cmath>
#include <cstring>

namespace mobile {
#ifdef FRONTIER_LARGE
constexpr int C=128, BLOCKS=8, POOL=C+128;
#else
constexpr int C=96, BLOCKS=5, POOL=C+128;
#endif
using V=v128_t;
inline V load(const float* p) { return wasm_v128_load(p); }
inline void put(float* p,V v) { wasm_v128_store(p,v); }
inline V add(V v,V w) { return wasm_f32x4_add(v,w); }
inline V sub(V v,V w) { return wasm_f32x4_sub(v,w); }
inline V mul(V v,V w) { return wasm_f32x4_mul(v,w); }
inline V fill(float v) { return wasm_f32x4_splat(v); }

template<int I,int O> struct Dense { float w[O/8][I][8], b[O]; };
template<int I> struct Kernel { float w[C/8][I][9][8],b[C]; };
struct Block {
  Kernel<C> c1,c2;
  Dense<C,C/4> se1;
  Dense<C/4,2*C> se2;
};
struct Net {
  Dense<64,128> g1;
  Dense<128,C> g2;
  Kernel<24> in;
  Block blocks[BLOCKS];
  Dense<C,C> pc;
  Dense<C,80> po;
  Dense<POOL,8> pg;
  Dense<C,32> vc;
  Dense<32*64+POOL,192> v1;
  Dense<192,8> vo;
};
static Net model;

template<int O> inline void dot8(const float* x,const float* w,float* y,const float* b,int inputs) {
  V lo=load(b),hi=load(b+4);
  for (int i=0;i<inputs;i++,w+=8) {
    V t=fill(x[i]);
    lo=add(lo,mul(t,load(w)));
    hi=add(hi,mul(t,load(w+4)));
  }
  put(y,lo);
  put(y+4,hi);
}
template<int I,int O>
inline void dense(const Dense<I,O>& d,const float* x,float* y,bool positive=false) {
  for(int k=0;k<O;k+=8) dot8<O>(x,d.w[k/8][0],y+k,d.b+k,I);
  if(positive) for(int k=0;k<O;k++) y[k]=std::max(0.f,y[k]);
}
template<int I,int O> void product(const float* x,const float* w,float* y,int rows) {
  for(int c=0;c<O;c+=8,w+=I*8) for(int r=0;r<rows;r+=4) {
    V a=fill(0),b=a,d=a,e=a,f=a,g=a,h=a,k=a;
    auto v=x+r*I;
    for(int i=0;i<I;i++) {
      V l=load(w+i*8),t=load(w+i*8+4);
      V p=fill(v[i]);
      a=add(a,mul(l,p));b=add(b,mul(t,p));
      p=fill(v[i+I]);
      d=add(d,mul(l,p));e=add(e,mul(t,p));
      p=fill(v[i+2*I]);
      f=add(f,mul(l,p));g=add(g,mul(t,p));
      p=fill(v[i+3*I]);
      h=add(h,mul(l,p));k=add(k,mul(t,p));
    }
    auto o=y+r*O+c;
    put(o,a);put(o+4,b);put(o+O,d);put(o+O+4,e);
    put(o+2*O,f);put(o+2*O+4,g);put(o+3*O,h);put(o+3*O+4,k);
  }
}

template<int I,int O>
void point(const Dense<I,O>& d,const float* x,float* y,bool positive) {
  product<I,O>(x,d.w[0][0],y,64);
  for(int r=0;r<64;r++) for(int k=0;k<O;k++) {
    float t=y[r*O+k]+d.b[k];
    y[r*O+k]=positive?std::max(t,0.f):t;
  }
}

template<int I> struct Spread {
  float w[16][I*C];
  void set(const Kernel<I>& v) {
    for(int b=0;b<C/8;b++) for(int i=0;i<I;i++) for(int j=0;j<8;j++){
      auto& a=v.w[b][i];
      float t[4][3];
      for(int c=0;c<3;c++){
        const float x=a[c][j], y=a[c+3][j], z=a[c+6][j];
        t[0][c]=x; t[1][c]=(x+y+z)*.5f; t[2][c]=(x-y+z)*.5f; t[3][c]=z;
      }
      for(int r=0;r<4;r++){
        const int off=(b*I+i)*8+j;
        const float x=t[r][0], y=t[r][1], z=t[r][2];
        w[4*r][off]=x; w[4*r+1][off]=(x+y+z)*.5f;
        w[4*r+2][off]=(x-y+z)*.5f; w[4*r+3][off]=z;
      }
    }
  }
};

static Spread<24> initial;
static Spread<C> kernels[BLOCKS][2];
static float src[16][16*C],prod[16][16*C];

void prepare() {
  initial.set(model.in);
  for(int i=0;i<BLOCKS;i++){
    kernels[i][0].set(model.blocks[i].c1);
    kernels[i][1].set(model.blocks[i].c2);
  }
}
template<int I> void conv(const Spread<I>& v,const float* x,float* y,const float* bias,bool positive) {
  for(int k=0;k<16;k++){
    const int r=(k/4)*2, c=(k%4)*2;
    for(int i=0;i<I;i+=4) {
      V t[4][4];
      for(int h=0;h<4;h++) {
        auto take=[&](int w) {
          const int a=r+h-1,b=c+w-1;
          return unsigned(a)<8 && unsigned(b)<8 ? load(x+(8*a+b)*I+i) : fill(0);
        };
        V a=take(0),b=take(1),d=take(2),e=take(3);
        t[h][0]=sub(a,d); t[h][1]=add(b,d); t[h][2]=sub(d,b); t[h][3]=sub(b,e);
      }
      for(int w=0;w<4;w++) {
        auto off=k*I+i;
        put(src[w]+off,sub(t[0][w],t[2][w]));
        put(src[4+w]+off,add(t[1][w],t[2][w]));
        put(src[8+w]+off,sub(t[2][w],t[1][w]));
        put(src[12+w]+off,sub(t[1][w],t[3][w]));
      }
    }
  }
  for(int u=0;u<16;u++) product<I,C>(src[u],v.w[u],prod[u],16);
  for(int k=0;k<16;k++) for(int i=0;i<C;i+=4) {
    V t[2][4];
    for(int w=0;w<4;w++) {
      int off=k*C+i;
      V a=load(prod[w]+off),b=load(prod[w+4]+off),d=load(prod[w+8]+off),e=load(prod[w+12]+off);
      t[0][w]=add(add(a,b),d);
      t[1][w]=sub(sub(b,d),e);
    }
    const int tile=(k/4)*16+(k%4)*2;
    for(int r=0;r<2;r++){
      V lo=add(load(bias+i),add(add(t[r][0],t[r][1]),t[r][2]));
      V hi=add(load(bias+i),sub(sub(t[r][1],t[r][2]),t[r][3]));
      auto out=y+(tile+8*r)*C+i;
      put(out,positive ? wasm_f32x4_max(lo,fill(0)):lo);
      put(out+C,positive ? wasm_f32x4_max(hi,fill(0)):hi);
    }
  }
}

void mean(const float* x,float* g) {
  for(int i=0;i<C;i+=4) {
    V t=fill(0);
    for(int r=0;r<64;r++) t=add(t,load(x+r*C+i));
    put(g+i,mul(t,fill(1.f/64.f)));
  }
}
static float featuresIn[64*24], body[64*C], tmp[64*C], hidden[64*C], local[64*80];
static float result[NPOL+1];
int predict(const u64* planes,const float* global,const int* indices,int n,float* out) {
  auto &net=model;
  for(int i=0;i<64;i++) for(int j=0;j<24;j++) featuresIn[i*24+j]=(planes[j]>>i)&1;
  float pool[POOL],g[C];
  dense(net.g1,global,pool+C,true);
  dense(net.g2,pool+C,g);
  conv(initial,featuresIn,body,g,true);
  for(int i=0;i<BLOCKS;i++){
    auto& z=net.blocks[i];
    conv(kernels[i][0],body,tmp,z.c1.b,true);
    conv(kernels[i][1],tmp,hidden,z.c2.b,false);
    mean(hidden,pool);
    float se[C/4],mix[2*C];
    dense(z.se1,pool,se,true);
    dense(z.se2,se,mix);
    for(int q=0;q<C;q++) mix[q]=1.f/(1.f+std::exp(-mix[q]));
    for(int q=0;q<64*C;q+=4){
      V branch=add(mul(load(hidden+q),load(mix+q%C)),load(mix+C+q%C));
      put(body+q,wasm_f32x4_max(fill(0),add(load(body+q),branch)));
    }
  }
  mean(body,pool);
  point(net.pc,body,tmp,true);
  point(net.po,tmp,local,false);
  float pg[8];
  dense(net.pg,pool,pg);
  float flat[64*32+POOL],v1[192],v[8];
  point(net.vc,body,flat,true);
  std::memcpy(flat+64*32,pool,sizeof(pool));
  dense(net.v1,flat,v1,true);
  dense(net.vo,v1,v);
  float high=std::max(v[0],std::max(v[1],v[2]));
  for(int i=0;i<3;i++) v[i]=std::exp(v[i]-high);
  out[0]=(v[0]-v[2])/(v[0]+v[1]+v[2]);
  for(int i=0;i<n;i++) {
    int j=indices ? indices[i] : i;
    out[i+1]=j<79*64 ? local[(j%64)*80+j/64] : pg[j-79*64];
  }
  return 1;
}
} // namespace mobile
