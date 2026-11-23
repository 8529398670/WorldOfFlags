package models

import (
	errors "errors"
	regexp "regexp"
	time "time"

	db "worldflags/server/db"
	encryption "worldflags/server/encryption"
)

// A player's WorldFlags progress: their game settings, overall stats, a
// mastery record per item for each game mode, and the streak runs they have
// finished. One record per account, in its own bucket, keyed by user id.
//
// The browser owns the game logic (static/js/game/engine.js) and sends the
// whole record back after answers. The server never trusts it: Sanitize
// rebuilds a known-good record from what was sent, the way the old
// stand-alone server.py did.

// Game modes with their own mastery progress (see static/js/game/config.js).
var ProgressModes = []string{ "flags" , "capitals" , "us-states" , "us-capitals" }

const (
	ProgressMasteryMin     = 1
	ProgressMasteryMax     = 10
	ProgressMasteryDefault = 3
	// Only the most recent finished streaks are kept, for the history screen.
	ProgressMaxStreaks = 100
	// Each mode's pool is at most ~200 items; anything past this is junk.
	ProgressMaxItems = 400
)

var progressCode = regexp.MustCompile( `^[A-Z]{2}$` )

type ItemProgress struct {
	Seen       int   `json:"seen"`
	Correct    int   `json:"correct"`
	Wrong      int   `json:"wrong"`
	Box        int   `json:"box" jsonschema_description:"Earned mastery, 0 to 10: up one per correct answer, down one per miss."`
	Streak     int   `json:"streak"`
	Mastered   bool  `json:"mastered"`
	NeedsRetry bool  `json:"needsRetry" jsonschema_description:"Missed last time, so it comes back soon."`
	LastSeen   int64 `json:"lastSeen" jsonschema_description:"Unix milliseconds."`
}

type GameSettings struct {
	Region  string `json:"region" jsonschema_description:"all, or one of Africa, Asia, Europe, North America, South America, Oceania."`
	Mode    string `json:"mode" jsonschema:"enum=flags,enum=capitals,enum=us-states,enum=us-capitals"`
	Mastery int    `json:"mastery" jsonschema_description:"Correct answers needed before an item counts as mastered, 1 to 10."`
}

type GameStats struct {
	Answered      int `json:"answered"`
	Correct       int `json:"correct"`
	CurrentStreak int `json:"currentStreak"`
	BestStreak    int `json:"bestStreak"`
}

type StreakRun struct {
	Len     int   `json:"len"`
	EndedAt int64 `json:"endedAt" jsonschema_description:"Unix milliseconds."`
}

type Progress struct {
	CreatedAt int64                              `json:"createdAt" jsonschema_description:"Unix milliseconds."`
	UpdatedAt int64                              `json:"updatedAt" jsonschema_description:"Unix milliseconds."`
	Settings  GameSettings                       `json:"settings"`
	Stats     GameStats                          `json:"stats"`
	Progress  map[string]map[string]ItemProgress `json:"progress" jsonschema_description:"Game mode to item code (ISO country or US state code) to its mastery record."`
	Streaks   []StreakRun                        `json:"streaks" jsonschema_description:"Finished streak runs, oldest first, at most 100."`
}

func nowMillis() ( result int64 ) {
	result = time.Now().UnixMilli()
	return
}

// EmptyProgress is a fresh game.
func EmptyProgress() ( result *Progress ) {
	now := nowMillis()
	result = &Progress{
		CreatedAt: now,
		UpdatedAt: now,
		Settings:  GameSettings{ Region: "all" , Mode: "flags" , Mastery: ProgressMasteryDefault },
		Progress:  map[string]map[string]ItemProgress{},
		Streaks:   []StreakRun{},
	}
	return
}

func knownMode( mode string ) ( result bool ) {
	for _ , each := range ProgressModes {
		if each == mode { result = true; return }
	}
	return
}

func clampInt( value int , low int , high int ) ( result int ) {
	result = value
	if result < low { result = low }
	if result > high { result = high }
	return
}

func atLeastZero( value int ) ( result int ) {
	result = value
	if result < 0 { result = 0 }
	return
}

// SanitizeProgress rebuilds a known-good record from what a browser sent.
// existing (nil for a first save) keeps createdAt authoritative.
func SanitizeProgress( incoming *Progress , existing *Progress ) ( result *Progress ) {
	result = EmptyProgress()
	if incoming == nil { return }

	if incoming.Settings.Region != "" && len( incoming.Settings.Region ) <= 40 {
		result.Settings.Region = incoming.Settings.Region
	}
	if knownMode( incoming.Settings.Mode ) { result.Settings.Mode = incoming.Settings.Mode }
	if incoming.Settings.Mastery != 0 {
		result.Settings.Mastery = clampInt( incoming.Settings.Mastery , ProgressMasteryMin , ProgressMasteryMax )
	}

	result.Stats = GameStats{
		Answered:      atLeastZero( incoming.Stats.Answered ),
		Correct:       atLeastZero( incoming.Stats.Correct ),
		CurrentStreak: atLeastZero( incoming.Stats.CurrentStreak ),
		BestStreak:    atLeastZero( incoming.Stats.BestStreak ),
	}

	for mode , items := range incoming.Progress {
		if knownMode( mode ) == false { continue }
		clean := map[string]ItemProgress{}
		for code , item := range items {
			if progressCode.MatchString( code ) == false { continue }
			if len( clean ) >= ProgressMaxItems { break }
			clean[ code ] = ItemProgress{
				Seen:       atLeastZero( item.Seen ),
				Correct:    atLeastZero( item.Correct ),
				Wrong:      atLeastZero( item.Wrong ),
				Box:        clampInt( item.Box , 0 , ProgressMasteryMax ),
				Streak:     atLeastZero( item.Streak ),
				Mastered:   item.Mastered,
				NeedsRetry: item.NeedsRetry,
				LastSeen:   item.LastSeen,
			}
		}
		result.Progress[ mode ] = clean
	}

	streaks := incoming.Streaks
	if len( streaks ) > ProgressMaxStreaks { streaks = streaks[ len( streaks ) - ProgressMaxStreaks: ] }
	for _ , run := range streaks {
		if run.Len <= 0 { continue }
		result.Streaks = append( result.Streaks , StreakRun{ Len: run.Len , EndedAt: run.EndedAt } )
	}

	if existing != nil && existing.CreatedAt != 0 {
		result.CreatedAt = existing.CreatedAt
	} else if incoming.CreatedAt > 0 && incoming.CreatedAt < result.CreatedAt {
		result.CreatedAt = incoming.CreatedAt
	}
	return
}

// GetProgress answers the account's progress, or a fresh game if it has none.
func GetProgress( store *db.Store , user_id uint64 ) ( result *Progress , err error ) {
	found := &Progress{}
	err = store.Get( db.BucketProgress , encryption.Uint64ToBytes( user_id ) , found )
	if errors.Is( err , db.ErrNotFound ) {
		err = nil
		result = EmptyProgress()
		return
	}
	if err != nil { return }
	if found.Progress == nil { found.Progress = map[string]map[string]ItemProgress{} }
	if found.Streaks == nil { found.Streaks = []StreakRun{} }
	result = found
	return
}

// SaveProgress sanitizes and stores what a browser sent, and answers what
// was stored.
func SaveProgress( store *db.Store , user_id uint64 , incoming *Progress ) ( result *Progress , err error ) {
	err = store.Write( func( tx *db.Tx ) ( tx_err error ) {
		key := encryption.Uint64ToBytes( user_id )
		var existing *Progress
		found := &Progress{}
		tx_err = tx.Get( db.BucketProgress , key , found )
		if tx_err == nil {
			existing = found
		} else if errors.Is( tx_err , db.ErrNotFound ) == false {
			return
		}
		tx_err = nil
		result = SanitizeProgress( incoming , existing )
		tx_err = tx.Put( db.BucketProgress , key , result )
		return
	} )
	return
}

// ResetProgress wipes the account's progress but keeps its game settings.
func ResetProgress( store *db.Store , user_id uint64 ) ( result *Progress , err error ) {
	current , err := GetProgress( store , user_id )
	if err != nil { return }
	fresh := EmptyProgress()
	fresh.Settings = current.Settings
	result , err = SaveProgress( store , user_id , fresh )
	return
}

// deleteProgressTx removes an account's progress with the account
// (DeleteUser).
func deleteProgressTx( tx *db.Tx , user_id uint64 ) ( err error ) {
	err = tx.Delete( db.BucketProgress , encryption.Uint64ToBytes( user_id ) )
	return
}
