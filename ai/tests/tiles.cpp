// 独立検算。ビット演算なしで4×4の連の呼吸点と8方向の挟みを直接調べる。
#include <array>
#include <cstdio>
#include <algorithm>
using namespace std;
int cell[36], seen[36], generation;
int counts[17][17][6][6], first[17][17][6][6];
constexpr int move4[]{1,-1,6,-6}, move8[]{1,-1,6,-6,5,-5,7,-7};

bool group(int at,int color) {
    seen[at]=generation;
    bool open=false;
    for(auto d:move4) {
        int j=at+d;
        if(cell[j]==0) open=true;
        if(seen[j]!=generation && cell[j]==color)
            open=group(j,color)||open;
    }
    return open;
}
bool legal(int at,int side) {
    for(auto d:move8) {
        int j=at+d;
        if(cell[j]!=3-side)continue;
        do {j+=d;}while(cell[j]==3-side);
        if(cell[j]==side)return true;
    }
    return false;
}
int main() {
    fill(cell,cell+36,-1);
    constexpr int powers=43046721;
    for(int code=0;code<powers;code++) {
        int n=code,used[3]{};
        generation++;
        for(int y=1;y<=4;y++)for(int x=1;x<=4;x++) {
            int v=n%3;
            n/=3;
            used[v]++;
            cell[y*6+x]=v;
        }
        bool ok=true;
        for(int y=1;y<=4&&ok;y++)for(int x=1;x<=4;x++) {
            int j=6*y+x;
            if(cell[j] && seen[j]!=generation && !group(j,cell[j])){ok=false;break;}
        }
        if(!ok)continue;
        int p=0,q=0;
        for(int y=1;y<=4;y++)for(int x=1;x<=4;x++) {
            int j=6*y+x;
            if(cell[j])continue;
            p+=legal(j,1);
            q+=legal(j,2);
        }
        int b=used[1],w=used[2];
        p=min(p,5);q=min(q,5);
        if(!counts[b][w][p][q]++)first[b][w][p][q]=code;
    }
    for(int b=0;b<=16;b++)for(int w=0;w<=16;w++)
    for(int p=0;p<=5;p++)for(int q=0;q<=5;q++)
        if(int k=counts[b][w][p][q])
            printf("%d %d %d %d %d %d\n",b,w,p,q,k,first[b][w][p][q]);
}
