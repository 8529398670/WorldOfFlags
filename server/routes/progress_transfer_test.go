package routes

import (
	json "encoding/json"
	testing "testing"

	fiber "github.com/gofiber/fiber/v3"

	apidoc "worldflags/server/apidoc"
	models "worldflags/server/models"
)

// WorldFlags' own part in an account transfer and a moved delete (AUTH-87,
// AUTH-89): a player's progress belongs to one person alone, so it moves
// with them, and the moved delete removes it at the source.

func progressPartOf( t *testing.T , reply map[ string ]any ) ( found map[ string ]any ) {
	t.Helper()
	parts , _ := reply[ "parts" ].( []any )
	for _ , each := range parts {
		if entry , ok := each.( map[ string ]any ); ok && entry[ "name" ] == "progress" { found = entry }
	}
	if found == nil { t.Fatalf( "no progress part in %v" , reply ) }
	return
}

func TestProgressMovesWithTheAccountAndIsDeletedAtTheSource( t *testing.T ) {
	fixture := newAuthFixture( t )
	bob , _ := models.CreateUser( fixture.store , "Bob" , models.RoleUser )
	if _ , err := models.SaveProgress( fixture.store , fixture.alice.ID , playedProgress( 5 , "FR" ) ); err != nil { t.Fatal( err ) }
	owner := fixture.signIn( t , fixture.owner.ID )

	status , bundle , reply := exportBundle( t , fixture.app , owner , "" , fixture.alice.ID )
	if status != fiber.StatusOK { t.Fatalf( "%d %v" , status , reply ) }
	names , _ := unpackBundle( t , bundle )
	hasPart := false
	for _ , name := range names { if name == "parts/progress.jsonl" { hasPart = true } }
	if hasPart == false { t.Fatalf( "no progress part in %v" , names ) }

	// A dry run keeps nothing.
	status , reply = importBundle( t , fixture.app , owner , "" , bob.ID , "dry_run=true" , bundle )
	if status != fiber.StatusOK || progressPartOf( t , reply )[ "imported" ] != float64( 1 ) { t.Fatalf( "%d %v" , status , reply ) }
	if got , _ := models.GetProgress( fixture.store , bob.ID ); got.Stats.Answered != 0 { t.Fatalf( "a dry run kept progress: %+v" , got ) }

	status , reply = importBundle( t , fixture.app , owner , "" , bob.ID , "" , bundle )
	if status != fiber.StatusOK || progressPartOf( t , reply )[ "imported" ] != float64( 1 ) { t.Fatalf( "%d %v" , status , reply ) }
	got , _ := models.GetProgress( fixture.store , bob.ID )
	if got.Stats.Answered != 5 || got.Progress[ "flags" ][ "FR" ].Seen != 5 || len( got.Progress[ "flags" ] ) != 1 { t.Fatalf( "imported: %+v" , got ) }

	// The source keeps it until the moved delete takes it away.
	if got , _ = models.GetProgress( fixture.store , fixture.alice.ID ); got.Stats.Answered != 5 { t.Fatalf( "export changed the source: %+v" , got ) }
	if status , reply = send( t , owner , "/api/admin/users/" + idText( fixture.alice.ID ) + "/delete" , fiber.Map{ "moved": true } ); status != fiber.StatusOK { t.Fatalf( "%d %v" , status , reply ) }
	if got , _ = models.GetProgress( fixture.store , fixture.alice.ID ); got.Stats.Answered != 0 { t.Fatalf( "progress left at the source: %+v" , got ) }
	if got , _ = models.GetProgress( fixture.store , bob.ID ); got.Stats.Answered != 5 { t.Fatalf( "the target lost it: %+v" , got ) }
}

func TestProgressImportClashesLikeACopy( t *testing.T ) {
	for mode , want := range map[ string ]int{ "skip": 5 , "suffix": 5 , "merge": 12 } {
		fixture := newAuthFixture( t )
		bob , _ := models.CreateUser( fixture.store , "Bob" , models.RoleUser )
		models.SaveProgress( fixture.store , fixture.alice.ID , playedProgress( 7 , "DE" ) )
		models.SaveProgress( fixture.store , bob.ID , playedProgress( 5 , "FR" ) )
		owner := fixture.signIn( t , fixture.owner.ID )
		_ , bundle , _ := exportBundle( t , fixture.app , owner , "" , fixture.alice.ID )
		status , reply := importBundle( t , fixture.app , owner , "" , bob.ID , "on_name_clash=" + mode , bundle )
		if status != fiber.StatusOK { t.Fatalf( "%s: %d %v" , mode , status , reply ) }
		got , _ := models.GetProgress( fixture.store , bob.ID )
		if got.Stats.Answered != want { t.Fatalf( "%s: answered %d, want %d" , mode , got.Stats.Answered , want ) }
		if mode == "merge" && len( got.Progress[ "flags" ] ) != 2 { t.Fatalf( "merge: %+v" , got.Progress ) }
	}
}

func TestProgressImportRefusesABadBundle( t *testing.T ) {
	fixture := newAuthFixture( t )
	bob , _ := models.CreateUser( fixture.store , "Bob" , models.RoleUser )
	owner := fixture.signIn( t , fixture.owner.ID )
	pack := func( lines ...string ) ( packed []byte ) {
		records := []json.RawMessage{}
		for _ , line := range lines { records = append( records , json.RawMessage( line ) ) }
		manifest := `{"format":1,"app":"{{app}}","exported_at":"2026-12-14T12:00:00Z","account":{"id":7,"display_name":"Dad","role":"user","expires_at":null},"parts":[{"name":"progress","records":` + idText( uint64( len( lines ) ) ) + `}],"not_transferred":[]}`
		packed = packBundle( t , []bundleEntry{ { Path: "manifest.json" , JSON: json.RawMessage( manifest ) } , { Path: "parts/progress.jsonl" , JSONL: records } } )
		return
	}
	cases := map[ string ][]byte{
		"a record of the wrong shape": pack( `{"stats":"lots"}` ) ,
		"two records":                 pack( `{"stats":{"answered":1}}` , `{"stats":{"answered":2}}` ) ,
	}
	for name , bundle := range cases {
		status , reply := importBundle( t , fixture.app , owner , "" , bob.ID , "" , bundle )
		if status != fiber.StatusBadRequest || reply[ "code" ] != apidoc.CodeBadBundle { t.Fatalf( "%s: %d %v" , name , status , reply ) }
		if got , _ := models.GetProgress( fixture.store , bob.ID ); got.Stats.Answered != 0 { t.Fatalf( "%s left progress: %+v" , name , got ) }
	}
	// Numbers out of range are cleaned as a save cleans them, not refused.
	status , reply := importBundle( t , fixture.app , owner , "" , bob.ID , "" , pack( `{"stats":{"answered":-4,"correct":3},"settings":{"mode":"nope","mastery":99},"progress":{"flags":{"FR":{"seen":2,"box":50},"zzz":{"seen":1}},"junk":{"FR":{"seen":1}}}}` ) )
	if status != fiber.StatusOK { t.Fatalf( "%d %v" , status , reply ) }
	got , _ := models.GetProgress( fixture.store , bob.ID )
	if got.Stats.Answered != 0 || got.Settings.Mode != "flags" || got.Settings.Mastery != models.ProgressMasteryMax || got.Progress[ "flags" ][ "FR" ].Box != models.ProgressMasteryMax || len( got.Progress[ "flags" ] ) != 1 || got.Progress[ "junk" ] != nil {
		t.Fatalf( "not cleaned: %+v" , got )
	}
}
