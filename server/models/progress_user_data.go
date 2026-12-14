package models

import (
	json "encoding/json"
	errors "errors"
	sort "sort"
	time "time"

	db "worldflags/server/db"
	encryption "worldflags/server/encryption"
)

// A player's progress in user-data copy and mirrors (user_data.go,
// mirror.go). It is one record per account, keyed by user id, with no id or
// name of its own, so it has its own Copy and Mirror instead of
// RegisterUserDataRecords. Nothing else in WorldFlags belongs to one person
// or is shared between people. It moves with its owner in a transfer or a
// move (Export, Import, Left).

const progressPart = "progress"

func init() {
	RegisterUserData( UserData{ Name: progressPart , Copy: copyProgress , Mirror: progressMirror{} , Export: exportProgress , Import: importProgress , Left: leftProgress } )
}

// readProgressTx is the account's stored progress, or nil when it has none.
func readProgressTx( tx *db.Tx , user_id uint64 ) ( result *Progress , err error ) {
	found := &Progress{}
	err = tx.Get( db.BucketProgress , encryption.Uint64ToBytes( user_id ) , found )
	if errors.Is( err , db.ErrNotFound ) {
		err = nil
		return
	}
	if err != nil { return }
	if found.Progress == nil { found.Progress = map[string]map[string]ItemProgress{} }
	if found.Streaks == nil { found.Streaks = []StreakRun{} }
	result = found
	return
}

// progressIsEmpty is true for a game nobody has played.
func progressIsEmpty( progress *Progress ) ( result bool ) {
	result = progress == nil || ( progress.Stats.Answered == 0 && len( progress.Streaks ) == 0 && len( progress.Progress ) == 0 )
	return
}

// mergeProgress puts source's play into target's record: per item the more
// recently seen record wins, answers add up, the best streak is the better of
// the two, and the target keeps its own settings and current streak.
func mergeProgress( target *Progress , source *Progress ) ( result *Progress ) {
	merged := *target
	merged.Progress = map[string]map[string]ItemProgress{}
	for mode , items := range target.Progress {
		merged.Progress[ mode ] = map[string]ItemProgress{}
		for code , item := range items { merged.Progress[ mode ][ code ] = item }
	}
	for mode , items := range source.Progress {
		if merged.Progress[ mode ] == nil { merged.Progress[ mode ] = map[string]ItemProgress{} }
		for code , item := range items {
			have , found := merged.Progress[ mode ][ code ]
			if found == false || item.LastSeen > have.LastSeen { merged.Progress[ mode ][ code ] = item }
		}
	}
	merged.Stats.Answered += source.Stats.Answered
	merged.Stats.Correct += source.Stats.Correct
	if source.Stats.BestStreak > merged.Stats.BestStreak { merged.Stats.BestStreak = source.Stats.BestStreak }
	merged.Streaks = append( append( []StreakRun{} , target.Streaks... ) , source.Streaks...  )
	sort.SliceStable( merged.Streaks , func( a int , b int ) bool { return merged.Streaks[ a ].EndedAt < merged.Streaks[ b ].EndedAt } )
	if len( merged.Streaks ) > ProgressMaxStreaks { merged.Streaks = merged.Streaks[ len( merged.Streaks ) - ProgressMaxStreaks: ] }
	if source.CreatedAt != 0 && source.CreatedAt < merged.CreatedAt { merged.CreatedAt = source.CreatedAt }
	merged.UpdatedAt = nowMillis()
	result = SanitizeProgress( &merged , target )
	result.CreatedAt , result.UpdatedAt = merged.CreatedAt , merged.UpdatedAt
	return
}

// copyProgress copies the source's progress to the target. A target that
// has not played takes it whole. One that has keeps its own under skip and
// suffix (a record with no name has nothing to suffix, and overwriting
// would lose play), and combines the two under merge.
func copyProgress( tx *db.Tx , from *User , to *User , ids *IDMap , options CopyOptions ) ( report PartReport , err error ) {
	source , err := readProgressTx( tx , from.ID )
	if err != nil || source == nil { return }
	report , err = placeProgress( tx , to , source , options )
	return
}

// placeProgress puts source into to's progress by the clash mode, the way
// a copy does and an import shares.
func placeProgress( tx *db.Tx , to *User , source *Progress , options CopyOptions ) ( report PartReport , err error ) {
	if progressIsEmpty( source ) { return }
	target , err := readProgressTx( tx , to.ID )
	if err != nil { return }
	key := encryption.Uint64ToBytes( to.ID )
	switch {
	case progressIsEmpty( target ):
		err = tx.Put( db.BucketProgress , key , source )
		report.Copied++
	case options.OnNameClash == ClashMerge:
		err = tx.Put( db.BucketProgress , key , mergeProgress( target , source ) )
		report.Merged++
		report.Clash( "progress" )
	default:
		report.Skipped++
		report.Clash( "progress" )
	}
	return
}

// exportProgress writes the account's progress, one record, when it has
// played. Progress belongs to one person alone, so it moves with them.
func exportProgress( tx *db.Tx , user *User , out *PartWriter ) ( err error ) {
	progress , err := readProgressTx( tx , user.ID )
	if err != nil || progressIsEmpty( progress ) { return }
	err = out.Write( progress )
	return
}

// importProgress reads the record back and places it as a copy does: a
// target that has not played takes it, one that has keeps its own under
// skip and suffix and combines the two under merge. The record is rebuilt
// the way a save is, keeping the source's own times; a bundle with more
// than one record is not one this app wrote.
func importProgress( tx *db.Tx , user *User , in *PartReader , ids *IDMap , options CopyOptions ) ( report PartReport , err error ) {
	incoming := &Progress{}
	if in.Next( incoming ) == false { return }
	extra := &Progress{}
	if in.Next( extra ) {
		err = BadBundle( "progress: more than one record" )
		return
	}
	if in.Err() != nil { return }
	clean := SanitizeProgress( incoming , nil )
	clean.CreatedAt , clean.UpdatedAt = incoming.CreatedAt , incoming.UpdatedAt
	if clean.CreatedAt <= 0 { clean.CreatedAt = nowMillis() }
	if clean.UpdatedAt <= 0 { clean.UpdatedAt = clean.CreatedAt }
	report , err = placeProgress( tx , user , clean , options )
	return
}

// leftProgress removes the account's progress at the source once it has
// moved away (AUTH-89).
func leftProgress( tx *db.Tx , user *User ) ( err error ) {
	err = deleteProgressTx( tx , user.ID )
	return
}

// progressMirror keeps one account's progress in step with another's. The
// record's id is the part's name, since an account has only one.
type progressMirror struct{}

func ( progressMirror ) MirrorFields() ( fields MirrorFields ) {
	fields = MirrorFields{ NameField: "-" } // progress has no name
	return
}

// progressRecord is the stored progress as a mirror sees it: its own fields,
// with updated_at (RFC 3339) for last-write-wins, an id and an owner.
func progressRecord( progress *Progress , user_id uint64 ) ( record MirrorRecord , err error ) {
	raw , err := json.Marshal( progress )
	if err != nil { return }
	record = MirrorRecord{}
	if err = json.Unmarshal( raw , &record ); err != nil { return }
	record[ "id" ] , _ = json.Marshal( progressPart )
	record[ "user_id" ] , _ = json.Marshal( user_id )
	record[ "updated_at" ] , _ = json.Marshal( time.UnixMilli( progress.UpdatedAt ).UTC() )
	return
}

func ( progressMirror ) MirrorList( tx *db.Tx , user *User ) ( records map[ string ]MirrorRecord , err error ) {
	records = map[ string ]MirrorRecord{}
	progress , err := readProgressTx( tx , user.ID )
	if err != nil || progress == nil || progressIsEmpty( progress ) { return }
	record , err := progressRecord( progress , user.ID )
	if err != nil { return }
	records[ progressPart ] = record
	return
}

func ( progressMirror ) MirrorWrite( tx *db.Tx , user *User , id string , record MirrorRecord , sync *MirrorSync ) ( new_id string , stored MirrorRecord , err error ) {
	incoming := &Progress{}
	raw , err := json.Marshal( record )
	if err != nil { return }
	if err = json.Unmarshal( raw , incoming ); err != nil { return }
	// Rebuilt the way a save is, but keeping the source's own times so the
	// copy hashes the same as the original and the two do not trade writes.
	clean := SanitizeProgress( incoming , nil )
	clean.CreatedAt , clean.UpdatedAt = incoming.CreatedAt , incoming.UpdatedAt
	if clean.CreatedAt <= 0 { clean.CreatedAt = nowMillis() }
	if clean.UpdatedAt <= 0 { clean.UpdatedAt = clean.CreatedAt }
	if err = tx.Put( db.BucketProgress , encryption.Uint64ToBytes( user.ID ) , clean ); err != nil { return }
	new_id = progressPart
	stored , err = progressRecord( clean , user.ID )
	return
}

func ( progressMirror ) MirrorDelete( tx *db.Tx , user *User , record MirrorRecord , sync *MirrorSync ) ( err error ) {
	err = tx.Delete( db.BucketProgress , encryption.Uint64ToBytes( user.ID ) )
	return
}
