// Métricas agregadas do site Kaeru: só o nome do clique e a página.
// Sem cookie, sem identificador de visitante, sem dado pessoal.
(function(){
  function enviar(evento){
    try{
      var corpo=JSON.stringify({evento:evento,pagina:location.pathname});
      if(navigator.sendBeacon){navigator.sendBeacon('/api/metrica',new Blob([corpo],{type:'application/json'}));}
      else{fetch('/api/metrica',{method:'POST',headers:{'Content-Type':'application/json'},body:corpo,keepalive:true}).catch(function(){});}
    }catch(e){}
  }
  document.addEventListener('click',function(e){
    var a=e.target.closest?e.target.closest('a'):null; if(!a)return;
    var evento=a.getAttribute('data-metric');
    if(!evento){
      var href=a.getAttribute('href')||'';
      if(href.indexOf('drive.google.com')>-1)evento='download';
      else if(href.indexOf('youtube.com')>-1||href.indexOf('youtu.be')>-1)evento='youtube';
      else if(href.indexOf('discord.gg')>-1)evento='discord';
      else if(href==='#loja'||href.indexOf('/loja')>-1)evento='loja';
    }
    if(evento)enviar(evento);
  },true);
})();
