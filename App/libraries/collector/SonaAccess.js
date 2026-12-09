var CollectorSona = (function ($) {
  var enabled = false;
  var surveyId = "";
  var endpoint = "";
  var completed = false;
  var pending = null;
  var startup = null;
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
        "aria-modal": "true"
      }).css({
        position: "fixed",
        inset: 0,
        zIndex: 2147483647,
        background: "#fff",
        overflowY: "auto",
        alignItems: "center",
        justifyContent: "center"
      }).appendTo("body");
    }

    var offline = project_json.phasetypes && project_json.phasetypes.offline;
    var useOffline = title === "Your SONA timeslot has closed" &&
      typeof offline === "string" &&
      offline.indexOf("{{task_title}}") !== -1 &&
      offline.indexOf("{{task_body_text}}") !== -1;

    overlay.empty().css({
      padding: useOffline ? 0 : "40px 20px",
      display: useOffline ? "block" : "flex"
    }).attr("aria-label", useOffline ? title : null)
      .attr("aria-labelledby", useOffline ? null : "collector_sona_heading");

    if (useOffline) {
      var page = offline
        .replace(/\{\{task_title\}\}/g, function () {
          return $("<div>").text(title).html();
        })
        .replace(/\{\{task_body_text\}\}/g, function () {
          return $("<div>").text(message).html();
        });

      $("<iframe>", {
        title: title,
        srcdoc: page
      }).css({
        display: "block",
        width: "100%",
        height: "100%",
        border: 0
      }).appendTo(overlay);
    } else {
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
    }

    overlay.attr("tabindex", "-1").trigger("focus");
  }

  function check(force) {
    if (!enabled) {
      return $.Deferred().resolve().promise();
    }
    completed = completed || reachedDebrief(project_json);
    if (completed) {
      return $.Deferred().resolve().promise();
    }

    if (force === false) {
      var procedure = project_json.parsed_proc || [];
      var nextPhase = procedure[Number(project_json.phase_no) + 1];
      var beforeDebrief = nextPhase &&
        String(nextPhase.phasetype).toLowerCase() === "jans_debrief";
      var now = performance.now();

      if (!beforeDebrief && now < allowedUntil) {
        if (now - checkedAt >= 60000) {
          check();
        }
        return $.Deferred().resolve().promise();
      }
    }

    if (pending) {
      return pending;
    }
    var deferred = $.Deferred();
    var promise = deferred.promise();
    pending = promise;

    function deny(title, message, retry) {
      allowedUntil = 0;
      pending = null;
      showMessage(title, message, retry);
      deferred.reject();
    }

    function unavailable() {
      deny("Your SONA timeslot could not be checked",
        "Please check your internet connection and try again. Your saved progress has been kept.", true);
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
        unavailable();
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
          unavailable();
          return;
        }

        remaining = Math.max(0,
          deadline - serverNow - (measuredAt - requestStarted) - 1000);
      }

      allowedUntil = measuredAt + remaining;
      checkedAt = measuredAt;
      pending = null;
      $("#collector_sona_access").remove();
      deferred.resolve();
    }).fail(unavailable);

    return promise;
  }

  function start() {
    if (startup) {
      return startup;
    }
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
    startup = check();
    return startup;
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