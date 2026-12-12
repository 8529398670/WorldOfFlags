package routes

import (
	testing "testing"

	fiber "github.com/gofiber/fiber/v3"

	models "worldflags/server/models"
)

// WorldFlags' own part in user-data copy and mirrors: a player's progress.

func playedProgress( answered int , code string ) ( progress *models.Progress ) {
	progress = models.EmptyProgress()
	progress.Stats = models.GameStats{ Answered: answered , Correct: answered , CurrentStreak: answered , BestStreak: answered }
	progress.Progress[ "flags" ] = map[ string ]models.ItemProgress{ code: { Seen: answered , Correct: answered , Box: 3 , LastSeen: 1000 + int64( answered ) } }
	return
}

func TestCopyingBringsTheProgressAcross( t *testing.T ) {
	fixture := newAuthFixture( t )
	bob , _ := models.CreateUser( fixture.store , "Bob" , models.RoleUser )
	if _ , err := models.SaveProgress( fixture.store , fixture.alice.ID , playedProgress( 5 , "FR" ) ); err != nil { t.Fatal( err ) }
	owner := fixture.signIn( t , fixture.owner.ID )

	status , reply := send( t , owner , copyPath( bob.ID ) , fiber.Map{ "from_user_id": fixture.alice.ID , "dry_run": true } )
	if status != fiber.StatusOK || part( t , reply , "progress" )[ "copied" ] != float64( 1 ) { t.Fatalf( "%d %v" , status , reply ) }
	if got , _ := models.GetProgress( fixture.store , bob.ID ); got.Stats.Answered != 0 { t.Fatal( "a dry run kept progress" ) }

	status , reply = send( t , owner , copyPath( bob.ID ) , fiber.Map{ "from_user_id": fixture.alice.ID } )
	if status != fiber.StatusOK || part( t , reply , "progress" )[ "copied" ] != float64( 1 ) { t.Fatalf( "%d %v" , status , reply ) }
	got , _ := models.GetProgress( fixture.store , bob.ID )
	if got.Stats.Answered != 5 || got.Progress[ "flags" ][ "FR" ].Seen != 5 { t.Fatalf( "%+v" , got ) }

	// Bob has played now: skip keeps his, merge combines the two.
	if _ , err := models.SaveProgress( fixture.store , fixture.alice.ID , playedProgress( 7 , "DE" ) ); err != nil { t.Fatal( err ) }
	status , reply = send( t , owner , copyPath( bob.ID ) , fiber.Map{ "from_user_id": fixture.alice.ID , "on_name_clash": "skip" } )
	if status != fiber.StatusOK || part( t , reply , "progress" )[ "skipped" ] != float64( 1 ) { t.Fatalf( "%d %v" , status , reply ) }
	if got , _ = models.GetProgress( fixture.store , bob.ID ); got.Stats.Answered != 5 { t.Fatalf( "skip changed it: %+v" , got ) }
	status , reply = send( t , owner , copyPath( bob.ID ) , fiber.Map{ "from_user_id": fixture.alice.ID , "on_name_clash": "merge" } )
	if status != fiber.StatusOK || part( t , reply , "progress" )[ "merged" ] != float64( 1 ) { t.Fatalf( "%d %v" , status , reply ) }
	got , _ = models.GetProgress( fixture.store , bob.ID )
	if got.Stats.Answered != 12 || got.Progress[ "flags" ][ "FR" ].Seen != 5 || got.Progress[ "flags" ][ "DE" ].Seen != 7 { t.Fatalf( "%+v" , got ) }
}

func TestAMirrorKeepsTheProgressInStep( t *testing.T ) {
	fixture := newAuthFixture( t )
	bob , _ := models.CreateUser( fixture.store , "Bob" , models.RoleUser )
	if _ , err := models.SaveProgress( fixture.store , fixture.alice.ID , playedProgress( 3 , "FR" ) ); err != nil { t.Fatal( err ) }
	owner := fixture.signIn( t , fixture.owner.ID )
	mirror := makeMirror( t , owner , fiber.Map{ "from_user_id": fixture.alice.ID , "to_user_id": bob.ID } )
	if got := mirrorPart( t , mirror , "progress" ); got[ "copied" ] != float64( 1 ) { t.Fatalf( "%v" , mirror ) }
	got , _ := models.GetProgress( fixture.store , bob.ID )
	if got.Stats.Answered != 3 { t.Fatalf( "%+v" , got ) }
	// Settled: a second sync has nothing to do.
	status , reply := send( t , owner , "/api/admin/mirrors/" + idText( uint64( mirror[ "id" ].( float64 ) ) ) + "/sync" , fiber.Map{} )
	if status != fiber.StatusOK { t.Fatalf( "%d %v" , status , reply ) }
	again := mirrorPart( t , reply[ "mirror" ].( map[ string ]any ) , "progress" )
	if again[ "copied" ] != float64( 0 ) || again[ "updated" ] != float64( 0 ) { t.Fatalf( "%v" , again ) }
	// More play follows.
	if _ , err := models.SaveProgress( fixture.store , fixture.alice.ID , playedProgress( 9 , "FR" ) ); err != nil { t.Fatal( err ) }
	status , reply = send( t , owner , "/api/admin/mirrors/" + idText( uint64( mirror[ "id" ].( float64 ) ) ) + "/sync" , fiber.Map{} )
	if status != fiber.StatusOK { t.Fatalf( "%d %v" , status , reply ) }
	if again = mirrorPart( t , reply[ "mirror" ].( map[ string ]any ) , "progress" ); again[ "updated" ] != float64( 1 ) { t.Fatalf( "%v" , again ) }
	if got , _ = models.GetProgress( fixture.store , bob.ID ); got.Stats.Answered != 9 { t.Fatalf( "%+v" , got ) }
}
