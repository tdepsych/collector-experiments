var CollectorSona = (function ($) {
  var enabled = false;
  var surveyId = "";
  var endpoint = "";
  var completed = false;
  var pending = null;
  var accessAllowed = false;
  var allowedUntil = 0;
  var checkedAt = 0;

  function matchingCheckpoint() {
    try {
      var saved = JSON.parse(window.localStorage.getItem("collector_resume"));
      if (saved && saved.location === Project.get_vars.location &&
          saved.condition_name === Project.get_vars.name &&
          (!saved.sona_id || !surveyId || saved.sona_id === surveyId)) {
        return saved;
      }
    } catch (error) {
      // Leave the existing checkpoint untouched.
    }
    return null;
  }

  function reachedDebrief(session) {
    if (!session || !Array.isArray(session.parsed_proc)) {
      return false;
    }
    var phase = Number(session.phase_no);
    var debrief = session.parsed_proc.findIndex(function (row) {
      return row && String(row.phasetype).toLowerCase() === "jans_debrief";
    });
    return debrief >= 0 && Number.isInteger(phase) &&
      phase >= debrief && phase <= session.parsed_proc.length;
  }

  function showMessage(title, message, retry) {
    var overlay = $("#collector_sona_access");
    if (!overlay.length) {
      overlay = $("<div>", {
        id: "collector_sona_access",
        role: "alertdialog",
        "aria-modal": "true",
        "aria-labelledby": "collector_sona_heading"
      }).css({
        position: "fixed",
        inset: 0,
        zIndex: 2147483647,
        background: "#fff",
        overflowY: "auto",
        padding: "40px 20px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center"
      }).appendTo("body");
    }
    overlay.empty();
    var card = $("<div>").css({
      width: "100%",
      maxWidth: "760px",
      color: "#222",
      lineHeight: 1.6,
      fontSize: "18px"
    }).appendTo(overlay);
    $("<h1>", { id: "collector_sona_heading", text: title })
      .css({ color: "#006599", fontSize: "32px", marginBottom: "24px" })
      .appendTo(card);
    $("<p>", { text: message }).appendTo(card);
    if (retry) {
      $("<button>", {
        type: "button",
        "class": "btn btn-primary",
        text: "Retry"
      }).on("click", function () {
        window.location.reload();
      }).appendTo(card);
    }
    overlay.attr("tabindex", "-1").trigger("focus");
  }

  function check() {
    if (!enabled || completed || reachedDebrief(project_json)) {
      completed = completed || (enabled && reachedDebrief(project_json));
      return $.Deferred().resolve().promise();
    }
    if (pending) {
      return pending;
    }
    var deferred = $.Deferred();
    pending = deferred.promise();
    var promise = pending;

    function deny(title, message, retry) {
      accessAllowed = false;
      allowedUntil = 0;
      pending = null;
      showMessage(title, message, retry);
      deferred.reject();
    }

    if (!/^[0-9]{1,32}$/.test(surveyId)) {
      deny("Your SONA sign-up could not be identified",
        "Please reopen your study link from SONA. If this continues, please contact the researcher.", false);
      return promise;
    }

    var requestStarted = performance.now();

    $.ajax({
      url: endpoint,
      type: "GET",
      dataType: "json",
      cache: false,
      timeout: 20000,
      data: {
        collector_action: "sona_check",
        survey_id: surveyId
      }
    }).done(function (result) {
      if (!result || result.study_id !== "2995" ||
          result.survey_id !== surveyId ||
          typeof result.recognised !== "boolean" ||
          typeof result.allowed !== "boolean" ||
          result.status !== (!result.recognised ? "unknown" :
            (result.allowed ? "open" : "expired")) ||
          (!result.recognised && !result.allowed)) {
        deny("Your SONA timeslot could not be checked",
          "Please check your internet connection and try again. Your saved progress has been kept.", true);
        return;
      }
      if (!result.allowed) {
        deny("Your SONA timeslot has closed",
          "Unfortunately, your SONA timeslot has now closed and is no longer accepting data. You are therefore unable to continue this study. If you believe this is an error, please contact the researcher.", false);
        return;
      }
      var measuredAt = performance.now();
      var remaining = Infinity;

      if (result.recognised) {
        var deadline = Date.parse(result.deadline_utc);
        var serverNow = Date.parse(result.server_now_utc);

        if (!Number.isFinite(deadline) || !Number.isFinite(serverNow)) {
          deny("Your SONA timeslot could not be checked",
            "Please check your internet connection and try again. Your saved progress has been kept.", true);
          return;
        }

        remaining = Math.max(0,
          deadline - serverNow - (measuredAt - requestStarted) - 1000);
      }

      accessAllowed = true;
      allowedUntil = measuredAt + remaining;
      checkedAt = measuredAt;
      pending = null;
      $("#collector_sona_access").remove();
      deferred.resolve();
    }).fail(function () {
      deny("Your SONA timeslot could not be checked",
        "Please check your internet connection and try again. Your saved progress has been kept.", true);
    });
    return promise;
  }

  function allowPhase() {
    if (!enabled || completed || reachedDebrief(project_json)) {
      return check();
    }

    var procedure = project_json.parsed_proc || [];
    var nextPhase = procedure[Number(project_json.phase_no) + 1];

    if (nextPhase &&
        String(nextPhase.phasetype).toLowerCase() === "jans_debrief") {
      return check();
    }

    var now = performance.now();

    if (accessAllowed && now < allowedUntil) {
      if (now - checkedAt >= 60000) {
        check();
      }

      return $.Deferred().resolve().promise();
    }

    return check();
  }

  function start() {
    enabled = Project.get_vars.location === "janschewitz" &&
      Project.get_vars.name === "sona" &&
      Project.get_vars.platform !== "preview" &&
      Project.get_vars.platform !== "onlinepreview";
    if (!enabled) {
      return check();
    }
    surveyId = String(Project.get_vars.sona || "");
    var saved = matchingCheckpoint();
    if (!surveyId && saved && saved.sona_id) {
      surveyId = saved.sona_id;
    }
    Project.get_vars.sona = surveyId;
    endpoint = project_json.this_condition.redcap_url;
    completed = reachedDebrief(saved);
    return check();
  }

  $(document).on("visibilitychange.collectorSona", function () {
    if (!document.hidden && enabled) {
      check();
    }
  });
  $(window).on("focus.collectorSona pageshow.collectorSona", function () {
    if (enabled) {
      check();
    }
  });

  return {
    start: start,
    check: check,
    allowPhase: allowPhase,
    restart: function () {
      completed = false;
      return check();
    }
  };
})(jQuery);

function check_sona_access() {
  CollectorSona.start().done(function () {
    Project.activate_pipe();
  });
}