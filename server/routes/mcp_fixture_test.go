package routes

import (
	json "encoding/json"
	io "io"
	http "net/http"
	filepath "path/filepath"
	strings "strings"
	testing "testing"
	fstest "testing/fstest"
	time "time"

	fiber "github.com/gofiber/fiber/v3"

	config "worldflags/server/config"
	errorpage "worldflags/server/errorpage"
	language "worldflags/server/language"
	db "worldflags/server/db"
	models "worldflags/server/models"
	security "worldflags/server/security"
	static "worldflags/server/static"
)

// Helpers the template keeps in mcp_test.go and maintenance_test.go, which
// this app does not carry; the template's newer tests (agent_keys_test.go,
// instances_isolation_test.go) build on them.

func testErrorPages( t *testing.T ) ( pages *errorpage.Pages ) {
	t.Helper()
	lang , err := language.Parse( []byte( "error_page:\n  home: \"Home\"\n  maintenance_title: \"Down for maintenance\"\n  maintenance_message: \"Soon.\"\n" ) )
	if err != nil { t.Fatal( err ) }
	pages = errorpage.New( lang )
	return
}

// These run /mcp end to end -- real database, real keys, the real route map --
// because the properties worth testing (a user key never sees an admin tool,
// a session is turned away, the owner rules still hold) live in the wiring
// between packages, not in any one of them.

type mcpFixture struct {
	app       *fiber.App
	store     *db.Store
	cfg       *config.Config
	owner     *models.User
	member    *models.User
	admin_key string
	user_key  string
}

func newMCPFixture( t *testing.T ) ( fixture *mcpFixture ) {
	t.Helper()
	cfg := &config.Config{
		ProjectName:    "Test",
		DatabasePath:   filepath.Join( t.TempDir() , "test.db" ),
		SecretKey:      strings.Repeat( "ab" , 32 ),
		CookieName:     "session",
		APIKeysEnabled: true,
		MCPEnabled:     true,
		InviteLinksEnabled: true,
		SessionTTL:     time.Hour,
	}
	manager , store , owner := testInstance( t , cfg )
	member , _ := models.CreateUser( store , "Member" , models.RoleUser )
	admin_key , _ , err := models.IssueAPIKey( store , owner.ID , "admin" , models.RoleAdmin , time.Hour )
	if err != nil { t.Fatal( err ) }
	// An admin's user-scoped key: the ceiling is what is being tested.
	user_key , _ , err := models.IssueAPIKey( store , owner.ID , "user" , models.RoleUser , time.Hour )
	if err != nil { t.Fatal( err ) }

	static_server , _ := static.New( fstest.MapFS{ "index.html": { Data: []byte( "index" ) } } )
	settings := config.NewStaticHolder( cfg )
	handlers := New( manager , settings , security.New( manager , settings ) , nil , static_server , "test" )
	app := fiber.New()
	app.Use( checkReplies( t ) )
	handlers.Register( app )

	fixture = &mcpFixture{ app: app , store: store , cfg: cfg , owner: owner , member: member , admin_key: admin_key , user_key: user_key }
	return
}

func ( fixture *mcpFixture ) post( t *testing.T , key string , body string , headers ...string ) ( status int , reply map[ string ]any ) {
	t.Helper()
	request , _ := http.NewRequest( http.MethodPost , "/mcp" , strings.NewReader( body ) )
	request.Header.Set( "Content-Type" , "application/json" )
	request.Header.Set( "Accept" , "application/json, text/event-stream" )
	if key != "" {
		request.Header.Set( "Authorization" , "Bearer "+key )
	}
	for index := 0; index+1 < len( headers ); index += 2 {
		request.Header.Set( headers[ index ] , headers[ index+1 ] )
	}
	response , err := fixture.app.Test( request )
	if err != nil { t.Fatal( err ) }
	raw , _ := io.ReadAll( response.Body )
	status = response.StatusCode
	if len( raw ) > 0 {
		json.Unmarshal( raw , &reply )
	}
	return
}

func rpc( method string , params string ) ( body string ) {
	body = `{"jsonrpc":"2.0","id":1,"method":"` + method + `","params":` + params + `}`
	return
}

func callTool( name string , args string ) ( body string ) {
	body = rpc( "tools/call" , `{"name":"`+name+`","arguments":`+args+`}` )
	return
}

func toolNames( reply map[ string ]any ) ( names []string ) {
	result , _ := reply[ "result" ].( map[ string ]any )
	tools , _ := result[ "tools" ].( []any )
	for _ , tool := range tools {
		names = append( names , tool.( map[ string ]any )[ "name" ].( string ) )
	}
	return
}

func toolFailed( t *testing.T , reply map[ string ]any ) ( failed bool , text string ) {
	t.Helper()
	result , ok := reply[ "result" ].( map[ string ]any )
	if ok == false { t.Fatalf( "no result in %v" , reply ) }
	failed , _ = result[ "isError" ].( bool )
	content := result[ "content" ].( []any )
	text = content[ 0 ].( map[ string ]any )[ "text" ].( string )
	return
}

func itoa( value uint64 ) ( result string ) {
	encoded , _ := json.Marshal( value )
	result = string( encoded )
	return
}

