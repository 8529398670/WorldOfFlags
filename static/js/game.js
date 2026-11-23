// The game's one global, for app.js. The game itself is ES modules in
// static/js/game/, which load after this plain script runs; game/main.js sets
// Game.start when it is ready. Game.init( me ) waits for that, so it does not
// matter which happens first.
const Game = {
  start: null,
  waiting: [],

  init( me ) {
    if ( Game.start ) return Game.start( me );
    return new Promise( ( resolve , reject ) => {
      Game.waiting.push( { me , resolve , reject } );
    } );
  },

  // Called by game/main.js once its modules have loaded.
  ready( start ) {
    Game.start = start;
    const waiting = Game.waiting;
    Game.waiting = [];
    waiting.forEach( ( each ) => {
      Promise.resolve().then( () => start( each.me ) ).then( each.resolve , each.reject );
    } );
  },
};
