#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 5616.88,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Yesenia",
      "Luis",
      "Leilani",
      "Dmitri"
    ],
    "unknown_members": []
  },
  "missing_information": [],
  "snap": {
    "eligible": true,
    "monthly_benefit": 899.0
  },
  "wic": {
    "eligible_members": [
      "Dmitri"
    ],
    "unknown_members": []
  }
}
EOF
