package backup

import (
	tar "archive/tar"
	gzip "compress/gzip"
	os "os"
	filepath "path/filepath"
	testing "testing"

	config "worldflags/server/config"
	db "worldflags/server/db"
	encryption "worldflags/server/encryption"
	instances "worldflags/server/instances"
	models "worldflags/server/models"
)

// Helpers the template keeps in backup_test.go, which this app does not
// carry; the template's restore_instance_test.go builds on them.

func testConfig( t *testing.T ) ( cfg *config.Config ) {
	t.Helper()
	directory := t.TempDir()
	cfg = &config.Config{
		ProjectName:   "Test",
		ConfigFile:    filepath.Join( directory , "config.yaml" ),
		SecretFile:    filepath.Join( directory , "secret.key" ),
		AppDir:        directory,
		DatabasePath:  filepath.Join( directory , "app.db" ),
		StorageDir:    filepath.Join( directory , "storage" ),
		Instances:     config.InstancesConfig{ MaxOpen: 2 },
		SecretKey:     encryption.GenerateKeyHex(),
		EncryptAtRest: true,
		Backups:       config.BackupsConfig{ Dir: filepath.Join( directory , "backups" ) },
	}
	if err := os.WriteFile( cfg.ConfigFile , []byte( "app:\n  name: Test\n" ) , 0o600 ); err != nil { t.Fatal( err ) }
	return
}

// openManager opens control.db and the instances under cfg, and closes them
// when the test ends (Close more than once is harmless).
func openManager( t *testing.T , cfg *config.Config ) ( manager *instances.Manager ) {
	t.Helper()
	manager , err := instances.Open( cfg )
	if err != nil { t.Fatal( err ) }
	t.Cleanup( func() { manager.Close() } )
	return
}

// newInstance makes an instance and puts the storage test file in its storage.
// release gives the instance back: call it before closing the manager, or the
// instance stays open (calling it twice is harmless).
func newInstance( t *testing.T , manager *instances.Manager , name string ) ( iid string , store *db.Store , release func() ) {
	t.Helper()
	instance , err := manager.Create( name )
	if err != nil { t.Fatal( err ) }
	iid = instance.IID
	store , release , err = manager.Acquire( iid )
	if err != nil { t.Fatal( err ) }
	t.Cleanup( release )
	photos := filepath.Join( store.StorageDir() , "photos" )
	if err = os.MkdirAll( photos , 0o700 ); err != nil { t.Fatal( err ) }
	if err = os.WriteFile( filepath.Join( photos , "a.txt" ) , []byte( "original" ) , 0o600 ); err != nil { t.Fatal( err ) }
	return
}

// userNames opens the deployment fresh, as a server start would, and lists
// one instance's accounts.
func userNames( t *testing.T , cfg *config.Config , iid string ) ( names []string ) {
	t.Helper()
	manager , err := instances.Open( cfg )
	if err != nil { t.Fatal( err ) }
	defer manager.Close()
	store , release , err := manager.Acquire( iid )
	if err != nil { t.Fatal( err ) }
	defer release()
	users , err := models.ListUsers( store )
	if err != nil { t.Fatal( err ) }
	for _ , user := range users {
		names = append( names , user.DisplayName )
	}
	return
}

func contains( names []string , wanted string ) ( result bool ) {
	for _ , name := range names {
		if name == wanted { result = true }
	}
	return
}

func members( t *testing.T , source string ) ( names map[string]bool ) {
	t.Helper()
	handle , err := os.Open( source )
	if err != nil { t.Fatal( err ) }
	defer handle.Close()
	zipped , err := gzip.NewReader( handle )
	if err != nil { t.Fatal( err ) }
	archive := tar.NewReader( zipped )
	names = map[string]bool{}
	for {
		header , next_err := archive.Next()
		if next_err != nil { return }
		names[ header.Name ] = true
	}
}

// writeTar makes an archive by hand, for the ones Create would never make.
func writeTar( t *testing.T , destination string , entries []tar.Header ) {
	t.Helper()
	output , err := os.Create( destination )
	if err != nil { t.Fatal( err ) }
	defer output.Close()
	zipped := gzip.NewWriter( output )
	archive := tar.NewWriter( zipped )
	for index := range entries {
		if err := archive.WriteHeader( &entries[ index ] ); err != nil { t.Fatal( err ) }
		if entries[ index ].Size > 0 {
			if _ , err := archive.Write( make( []byte , entries[ index ].Size ) ); err != nil { t.Fatal( err ) }
		}
	}
	archive.Close()
	zipped.Close()
}

// writeTarBodies makes an archive by hand with real contents, in the order given.
func writeTarBodies( t *testing.T , destination string , bodies map[string][]byte , order []string ) {
	t.Helper()
	output , err := os.Create( destination )
	if err != nil { t.Fatal( err ) }
	defer output.Close()
	zipped := gzip.NewWriter( output )
	archive := tar.NewWriter( zipped )
	for _ , name := range order {
		body := bodies[ name ]
		if err := archive.WriteHeader( &tar.Header{ Name: name , Typeflag: tar.TypeReg , Mode: 0o600 , Size: int64( len( body ) ) } ); err != nil { t.Fatal( err ) }
		if _ , err := archive.Write( body ); err != nil { t.Fatal( err ) }
	}
	archive.Close()
	zipped.Close()
}

