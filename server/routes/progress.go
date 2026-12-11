package routes

import (
	fiber "github.com/gofiber/fiber/v3"

	apidoc "worldflags/server/apidoc"
	logs "worldflags/server/logs"
	models "worldflags/server/models"
	security "worldflags/server/security"
)

// The game's routes: each player's own progress. The browser runs the game
// (static/js/game/) and sends the whole record back after answers; the
// server only sanitizes and stores it. See models/progress.go.

type progressRequest struct {
	Progress *models.Progress `json:"progress" jsonschema_description:"Your whole progress record, as GET /api/progress answers it. Anything malformed is dropped or clamped."`
}

type progressReply struct {
	Progress *models.Progress `json:"progress"`
}

// getProgress answers the caller's progress, or a fresh game.
//
// @route("GET /api/progress", summary="Your game progress",
//     tag="Game",
//     description="Your WorldFlags progress: game settings (mode, region, mastery), overall stats, a "
//         "mastery record per flag for each game mode, and your finished streaks. A fresh game if you "
//         "have not played yet.",
//     mcp="get_progress", read_only=True,
// )
func ( handlers *Handlers ) getProgress( c fiber.Ctx , in *apidoc.None ) ( reply *progressReply , err error ) {
	actor := security.ActorFrom( c )
	progress , err := models.GetProgress( handlers.store( c ) , actor.User.ID )
	if err != nil { return }
	reply = &progressReply{ Progress: progress }
	return
}

// saveProgress replaces the caller's progress with what the game sends after
// answers. The whole record each time, so an undo is the same call with the
// record from before.
//
// @route("POST /api/progress", summary="Save your game progress",
//     tag="Game", errors=(400,),
//     description="Replace your WorldFlags progress with the record sent (the shape GET /api/progress "
//         "answers). The server keeps createdAt, sets updatedAt, clamps numbers and drops unknown modes "
//         "and codes, and answers what it stored.",
//     mcp_note="get_progress first, change it, and send the whole record back.",
//     mcp="save_progress",
// )
func ( handlers *Handlers ) saveProgress( c fiber.Ctx , in *progressRequest ) ( reply *progressReply , err error ) {
	if in.Progress == nil {
		err = refuse( fiber.StatusBadRequest , "progress is required" )
		return
	}
	actor := security.ActorFrom( c )
	progress , err := models.SaveProgress( handlers.store( c ) , actor.User.ID , in.Progress )
	if err != nil { return }
	reply = &progressReply{ Progress: progress }
	return
}

// resetProgress starts the caller's game over: every mode's mastery, the
// stats and the streak history go; the game settings stay.
//
// @route("POST /api/progress/reset", summary="Reset your game progress",
//     tag="Game",
//     description="Start over: clears every mode's mastery, your stats and your streak history. Your "
//         "game settings (mode, region, mastery) stay. Answers the fresh record; saving the old record "
//         "back with POST /api/progress undoes it.",
//     mcp="reset_progress", destructive=True,
// )
func ( handlers *Handlers ) resetProgress( c fiber.Ctx , in *apidoc.None ) ( reply *progressReply , err error ) {
	actor := security.ActorFrom( c )
	progress , err := models.ResetProgress( handlers.store( c ) , actor.User.ID )
	if err != nil { return }
	handlers.audit( c , logs.KindAuth , "reset own game progress" , fiber.Map{} )
	reply = &progressReply{ Progress: progress }
	return
}
